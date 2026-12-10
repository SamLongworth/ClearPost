import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseKeyring } from "@/lib/crypto/secretBox";
import { ReauthRequiredError } from "@/lib/xero/errors";
import type { TokenSet } from "@/lib/xero/oauth";
import { getAccessToken, openTokens, sealTokens, type SecretStore, type StoredSecret } from "@/lib/xero/tokens";

const k1 = randomBytes(32).toString("base64");
const k2 = randomBytes(32).toString("base64");
const ring = parseKeyring(`1:${k1}`);
const NOW = new Date("2026-12-01T10:00:00Z");

function tokens(accessToken: string, expiresInMin: number, refreshToken = `rt-${accessToken}`): TokenSet {
  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: new Date(NOW.getTime() + expiresInMin * 60_000).toISOString(),
    scopes: [],
  };
}

/** In-memory connection_secrets with the same optimistic-concurrency rule. */
function memoryStore(initial: TokenSet | null, keyring = ring) {
  let row: StoredSecret | null = initial
    ? { ...sealTokens(initial, "conn", "tenant", keyring), version: 0 }
    : null;
  const store: SecretStore & { row: () => StoredSecret | null; reauth: ReturnType<typeof vi.fn<() => void>>; bump: (t: TokenSet) => void } = {
    row: () => row,
    reauth: vi.fn<() => void>(),
    bump(t) {
      row = { ...sealTokens(t, "conn", "tenant", ring), version: (row?.version ?? 0) + 1 };
    },
    async load() {
      return row;
    },
    async save(_c, _t, sealed, _tok, expected) {
      if (expected !== null && row && row.version !== expected) return false;
      row = { ...sealed, version: expected === null ? 0 : expected + 1 };
      return true;
    },
    async markNeedsReauth() {
      store.reauth();
    },
  };
  return store;
}

describe("getAccessToken", () => {
  it("returns the stored token while it is fresh, without refreshing", async () => {
    const store = memoryStore(tokens("fresh", 20));
    const refresh = vi.fn();
    expect(await getAccessToken("conn", "tenant", { store, keyring: ring, refresh, now: () => NOW })).toBe("fresh");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes proactively inside the 5-minute margin and stores the rotated tokens", async () => {
    const store = memoryStore(tokens("old", 4));
    const refresh = vi.fn().mockResolvedValue(tokens("new", 30, "rt-rotated"));
    expect(await getAccessToken("conn", "tenant", { store, keyring: ring, refresh, now: () => NOW })).toBe("new");
    expect(refresh).toHaveBeenCalledWith("rt-old");
    const saved = openTokens(store.row()!, "conn", "tenant", ring);
    expect(saved.refreshToken).toBe("rt-rotated");
    expect(store.row()!.version).toBe(1);
  });

  it("refreshes when forced after a 401", async () => {
    const store = memoryStore(tokens("fresh", 20));
    const refresh = vi.fn().mockResolvedValue(tokens("forced", 30));
    expect(await getAccessToken("conn", "tenant", { store, keyring: ring, refresh, now: () => NOW }, true)).toBe("forced");
  });

  it("uses the other worker's tokens when it loses a refresh race", async () => {
    const store = memoryStore(tokens("old", 1));
    const refresh = vi.fn().mockImplementation(async () => {
      store.bump(tokens("theirs", 30)); // another worker saved first
      return tokens("mine", 30);
    });
    expect(await getAccessToken("conn", "tenant", { store, keyring: ring, refresh, now: () => NOW })).toBe("theirs");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("marks the connection needs_reauth when the refresh token is rejected", async () => {
    const store = memoryStore(tokens("old", 1));
    const refresh = vi.fn().mockRejectedValue(new ReauthRequiredError());
    await expect(getAccessToken("conn", "tenant", { store, keyring: ring, refresh, now: () => NOW })).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(store.reauth).toHaveBeenCalledOnce();
  });

  it("marks needs_reauth when no tokens are stored", async () => {
    const store = memoryStore(null);
    await expect(getAccessToken("conn", "tenant", { store, keyring: ring, refresh: vi.fn(), now: () => NOW })).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(store.reauth).toHaveBeenCalledOnce();
  });

  it("re-seals tokens under the current key after rotation", async () => {
    const store = memoryStore(tokens("fresh", 20), ring);
    const rotated = parseKeyring(`1:${k1},2:${k2}`);
    expect(await getAccessToken("conn", "tenant", { store, keyring: rotated, refresh: vi.fn(), now: () => NOW })).toBe("fresh");
    expect(store.row()!.keyVersion).toBe(2);
  });
});
