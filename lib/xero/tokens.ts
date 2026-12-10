import { open, seal, type Keyring } from "@/lib/crypto/secretBox";
import { ReauthRequiredError } from "./errors";
import type { TokenSet } from "./oauth";

/** Refresh when the access token has less than this left. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type StoredSecret = { ciphertext: string; keyVersion: number; version: number };

/** Persistence for connection_secrets (service role). Kept narrow so it can be faked in tests. */
export interface SecretStore {
  load(connectionId: string): Promise<StoredSecret | null>;
  /** Writes only if the row is still at expectedVersion (null = insert or overwrite). Returns false on a lost race. */
  save(
    connectionId: string,
    tenantId: string,
    sealed: { ciphertext: string; keyVersion: number },
    tokens: TokenSet,
    expectedVersion: number | null,
  ): Promise<boolean>;
  markNeedsReauth(connectionId: string, tenantId: string): Promise<void>;
}

/** Binds ciphertext to its row: a token blob moved to another connection will not decrypt. */
export function tokenAad(connectionId: string, tenantId: string): string {
  return `connection_secrets:${connectionId}:${tenantId}`;
}

export function sealTokens(tokens: TokenSet, connectionId: string, tenantId: string, keyring: Keyring) {
  return seal(JSON.stringify(tokens), tokenAad(connectionId, tenantId), keyring);
}

export function openTokens(stored: StoredSecret, connectionId: string, tenantId: string, keyring: Keyring): TokenSet {
  return JSON.parse(open(stored, tokenAad(connectionId, tenantId), keyring)) as TokenSet;
}

export type TokenManagerDeps = {
  store: SecretStore;
  keyring: Keyring;
  refresh: (refreshToken: string) => Promise<TokenSet>;
  now?: () => Date;
};

/**
 * Returns a usable access token, refreshing first when it is close to expiry (or when
 * `force` is set after a 401). Xero rotates refresh tokens on every refresh, so writes use
 * optimistic concurrency: if another worker refreshed first, we use its tokens instead.
 * An invalid refresh token marks the connection needs_reauth.
 */
export async function getAccessToken(
  connectionId: string,
  tenantId: string,
  deps: TokenManagerDeps,
  force = false,
): Promise<string> {
  const now = deps.now ?? (() => new Date());

  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = await deps.store.load(connectionId);
    if (!stored) {
      await deps.store.markNeedsReauth(connectionId, tenantId);
      throw new ReauthRequiredError("No Xero tokens are stored for this connection.");
    }
    const tokens = openTokens(stored, connectionId, tenantId, deps.keyring);
    const expiresAt = new Date(tokens.accessTokenExpiresAt).getTime();
    const fresh = expiresAt - now().getTime() > REFRESH_MARGIN_MS;
    if (fresh && !force) {
      // Re-seal tokens written under an old key while we have them open.
      if (stored.keyVersion !== deps.keyring.current) {
        await deps.store.save(connectionId, tenantId, sealTokens(tokens, connectionId, tenantId, deps.keyring), tokens, stored.version);
      }
      return tokens.accessToken;
    }

    let next: TokenSet;
    try {
      next = await deps.refresh(tokens.refreshToken);
    } catch (err) {
      if (err instanceof ReauthRequiredError) await deps.store.markNeedsReauth(connectionId, tenantId);
      throw err;
    }
    const saved = await deps.store.save(
      connectionId,
      tenantId,
      sealTokens(next, connectionId, tenantId, deps.keyring),
      next,
      stored.version,
    );
    if (saved) return next.accessToken;
    // Lost the race: someone else refreshed. Reload and use theirs.
    force = false;
  }
  throw new Error("Could not settle Xero token refresh after several attempts.");
}
