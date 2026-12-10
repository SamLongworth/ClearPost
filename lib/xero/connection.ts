import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { keyringFromEnv, SecretBoxError, type Keyring } from "@/lib/crypto/secretBox";
import { bankHashKeyFromEnv } from "@/lib/crypto/bank";
import type { BankCrypto } from "./bankSync";
import { AiConfigError, AiRequestError, AiTransientError, SpendCapError } from "@/lib/ai/errors";
import { PersistenceError } from "@/lib/jobs/errors";
import { EmailConfigError } from "@/lib/email/links";
import { EmailContentError } from "@/lib/email/templates";
import { EmailDeliveryError } from "@/lib/email/postmark";
import { XeroApi } from "./api";
import { recheckUnmatchedInvoices } from "@/modules/ap/pipeline/recheck";
import { xeroConfigFromEnv } from "./config";
import { RateLimitError, ReauthRequiredError, TransientXeroError, XeroRequestError, XeroValidationError, XeroWaitError } from "./errors";
import { refreshTokenSet, revokeRefreshToken } from "./oauth";
import { supabaseReferenceStore, supabaseSecretStore } from "./stores";
import { syncReferenceData, type SyncCursors } from "./sync";
import { getAccessToken, openTokens, type TokenManagerDeps } from "./tokens";

/** Messages from our own error types are safe to store and show; anything else is replaced. */
export function safeErrorMessage(err: unknown): string {
  if (
    err instanceof RateLimitError ||
    err instanceof ReauthRequiredError ||
    err instanceof TransientXeroError ||
    err instanceof XeroRequestError ||
    err instanceof XeroValidationError || // our own sentence; Xero's text is kept apart and never logged
    err instanceof XeroWaitError ||
    err instanceof SecretBoxError ||
    err instanceof AiTransientError ||
    err instanceof AiRequestError ||
    err instanceof SpendCapError ||
    err instanceof AiConfigError ||
    err instanceof PersistenceError ||
    err instanceof EmailConfigError ||
    err instanceof EmailContentError ||
    err instanceof EmailDeliveryError
  ) {
    return err.message;
  }
  return "Unexpected error. See the server logs.";
}

/** Keys for storing suppliers' bank details from Xero; without them the sync skips bank details (names only logged). */
function bankCryptoFromEnv(): BankCrypto | null {
  try {
    return { keyring: keyringFromEnv(), hashKey: bankHashKeyFromEnv() };
  } catch {
    console.warn("xero sync: bank details skipped (check ENCRYPTION_KEYS and BANK_HASH_KEY)");
    return null;
  }
}

export function tokenDeps(service: SupabaseClient): TokenManagerDeps {
  const config = xeroConfigFromEnv();
  return {
    store: supabaseSecretStore(service),
    keyring: keyringFromEnv(),
    refresh: (refreshToken) => refreshTokenSet(config, refreshToken),
  };
}

type ConnectionRow = {
  id: string;
  tenant_id: string;
  provider: string;
  status: string;
  external_org_id: string | null;
  sync_cursors: SyncCursors | null;
  rate_limited_until: string | null;
};

async function loadConnection(service: SupabaseClient, connectionId: string): Promise<ConnectionRow> {
  const { data, error } = await service
    .from("connections")
    .select("id, tenant_id, provider, status, external_org_id, sync_cursors, rate_limited_until")
    .eq("id", connectionId)
    .maybeSingle();
  if (error || !data) throw new Error("Connection not found.");
  return data as ConnectionRow;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Runs one incremental sync for a Xero connection. Called by the worker. */
export async function runXeroSync(service: SupabaseClient, connectionId: string): Promise<void> {
  const conn = await loadConnection(service, connectionId);
  if (conn.provider !== "xero" || conn.status !== "connected" || !conn.external_org_id) return; // nothing to do
  if (conn.rate_limited_until && new Date(conn.rate_limited_until).getTime() > Date.now()) {
    throw new RateLimitError(Math.ceil((new Date(conn.rate_limited_until).getTime() - Date.now()) / 1000), "paused");
  }

  const deps = tokenDeps(service);
  const api = new XeroApi({
    xeroTenantId: conn.external_org_id,
    getAccessToken: (force) => getAccessToken(conn.id, conn.tenant_id, deps, force),
  });

  try {
    const result = await syncReferenceData(api, supabaseReferenceStore(service, conn.tenant_id, conn.id, bankCryptoFromEnv()), conn.sync_cursors ?? {});
    const now = new Date().toISOString();
    await service
      .from("connections")
      .update({
        last_synced_at: now,
        last_sync_error: null,
        rate_limited_until: null,
        ...(result.fullContacts ? { last_full_sync_at: now } : {}),
      })
      .eq("id", conn.id);
    await recordSystemEvent(service, {
      tenantId: conn.tenant_id,
      type: "xero.sync_completed",
      detail: {
        summary: `Synced from Xero: ${plural(result.suppliers, "contact", "contacts")}, ${plural(result.accounts, "nominal code", "nominal codes")}, ${plural(result.taxRates, "tax rate", "tax rates")}, ${plural(result.trackingOptions, "tracking option", "tracking options")}`,
        suppliers: result.suppliers,
        accounts: result.accounts,
        tax_rates: result.taxRates,
        tracking_options: result.trackingOptions,
        full: result.fullContacts,
      },
    });
    // Invoices that were waiting for their supplier to exist in Xero are checked again. The sync itself has
    // succeeded, so a problem here is logged, not retried as a failed sync.
    try {
      await recheckUnmatchedInvoices(service, conn.tenant_id, `xero-sync:${now}`);
    } catch {
      console.error(`xero sync ${conn.id}: could not queue the re-check of unmatched invoices`);
    }
  } catch (err) {
    const update: Record<string, unknown> = { last_sync_error: safeErrorMessage(err) };
    if (err instanceof RateLimitError) {
      update.rate_limited_until = new Date(Date.now() + err.retryAfterSeconds * 1000).toISOString();
    }
    if (!(err instanceof ReauthRequiredError)) {
      // needs_reauth already wrote its own state and message.
      await service.from("connections").update(update).eq("id", conn.id);
    }
    throw err;
  }
}

export type RevokeDeps = { keyring: Keyring; revoke: (refreshToken: string) => Promise<void> };

export function defaultRevokeDeps(): RevokeDeps {
  const config = xeroConfigFromEnv();
  return { keyring: keyringFromEnv(), revoke: (refreshToken) => revokeRefreshToken(config, refreshToken) };
}

/**
 * Offboarding (security review, finding 11): revokes Clearpost's access in Xero itself, then deletes the stored
 * keys, whatever Xero answered. Run by the worker (the xero.revoke job), which holds the encryption keys; the
 * operator's terminal does not. Audited, saying whether Xero confirmed it.
 */
export async function revokeConnection(service: SupabaseClient, connectionId: string, deps: RevokeDeps = defaultRevokeDeps()): Promise<"revoked" | "no_keys" | "failed"> {
  const conn = await loadConnection(service, connectionId);
  const stored = await supabaseSecretStore(service).load(conn.id);
  let outcome: "revoked" | "no_keys" | "failed" = "no_keys";
  if (stored) {
    try {
      await deps.revoke(openTokens(stored, conn.id, conn.tenant_id, deps.keyring).refreshToken);
      outcome = "revoked";
    } catch (err) {
      outcome = "failed";
      console.error(`xero revoke failed for ${conn.id}: ${safeErrorMessage(err)}`);
    }
  }
  const del = await service.from("connection_secrets").delete().eq("connection_id", conn.id);
  if (del.error) throw new Error("Could not delete the Xero keys.");
  await recordSystemEvent(service, {
    tenantId: conn.tenant_id,
    type: "xero.access_revoked",
    detail: {
      summary:
        outcome === "revoked"
          ? "Clearpost's access was revoked in Xero and its Xero keys deleted (offboarding)."
          : outcome === "no_keys"
            ? "No Xero keys were held, so there was nothing to revoke (offboarding)."
            : "Clearpost's Xero keys were deleted, but Xero did not confirm the revocation: remove Clearpost under Settings, Connected apps in Xero (offboarding).",
      outcome,
    },
  });
  return outcome;
}

/** Keeps a quiet connection's 60-day refresh token alive by refreshing it. */
export async function keepConnectionAlive(service: SupabaseClient, connectionId: string): Promise<void> {
  const conn = await loadConnection(service, connectionId);
  if (conn.provider !== "xero" || conn.status !== "connected") return;
  await getAccessToken(conn.id, conn.tenant_id, tokenDeps(service), true);
}
