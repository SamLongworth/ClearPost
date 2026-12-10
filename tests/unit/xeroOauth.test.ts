import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseKeyring } from "@/lib/crypto/secretBox";
import { XERO_SCOPES } from "@/lib/xero/config";
import { RateLimitError, ReauthRequiredError, TransientXeroError, XeroRequestError } from "@/lib/xero/errors";
import { openFlow, sealFlow } from "@/lib/xero/flowCookie";
import {
  authEventIdFromAccessToken,
  buildAuthorizeUrl,
  exchangeCode,
  listConnections,
  pkceChallenge,
  refreshTokenSet,
  statesMatch,
} from "@/lib/xero/oauth";

const config = {
  clientId: "client-id",
  clientSecret: "client-secret",
  redirectUri: "http://localhost:3000/api/xero/callback",
  usePkce: false,
  maxConnections: 5,
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("authorize URL", () => {
  it("contains the documented parameters and the least-privilege scopes", () => {
    const url = new URL(buildAuthorizeUrl(config, "state-123", null));
    expect(url.origin + url.pathname).toBe("https://login.xero.com/identity/connect/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-id");
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    expect(url.searchParams.get("state")).toBe("state-123");
    expect(url.searchParams.get("scope")).toBe(XERO_SCOPES.join(" "));
    expect(url.searchParams.get("scope")).not.toContain("accounting.transactions");
    expect(url.searchParams.has("code_challenge")).toBe(false);
  });

  it("adds an S256 challenge when PKCE is on", () => {
    const url = new URL(buildAuthorizeUrl({ ...config, usePkce: true }, "s", "verifier"));
    expect(url.searchParams.get("code_challenge")).toBe(pkceChallenge("verifier"));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

describe("PKCE and state", () => {
  it("matches the RFC 7636 appendix B test vector", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  it("compares state strictly", () => {
    expect(statesMatch("abc", "abc")).toBe(true);
    expect(statesMatch("abc", "abd")).toBe(false);
    expect(statesMatch("abc", "ab")).toBe(false);
    expect(statesMatch("abc", null)).toBe(false);
  });
});

describe("flow cookie", () => {
  const ring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
  const flow = { state: "s", codeVerifier: null, tenantId: "t", userId: "u", createdAt: 1_000_000 };

  it("round-trips and hides its contents", () => {
    const cookie = sealFlow(flow, ring);
    expect(cookie).not.toContain("tenantId");
    expect(openFlow(cookie, ring, 1_000_000 + 1000)).toEqual(flow);
  });
  it("expires after ten minutes", () => {
    expect(openFlow(sealFlow(flow, ring), ring, 1_000_000 + 11 * 60_000)).toBeNull();
  });
  it("rejects tampering", () => {
    const cookie = sealFlow(flow, ring);
    expect(openFlow(cookie.slice(0, -2) + "AA", ring, 1_000_000)).toBeNull();
    expect(openFlow("garbage", ring, 1_000_000)).toBeNull();
  });
});

describe("token endpoint", () => {
  const now = new Date("2026-12-01T10:00:00Z");

  it("exchanges a code with Basic auth and the redirect URI", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json(200, { access_token: "at", refresh_token: "rt", expires_in: 1800, token_type: "Bearer", scope: "offline_access accounting.invoices" }),
    );
    const tokens = await exchangeCode(config, "the-code", null, fetchMock, now);
    expect(tokens).toEqual({
      accessToken: "at",
      refreshToken: "rt",
      accessTokenExpiresAt: "2026-12-01T10:30:00.000Z",
      scopes: ["offline_access", "accounting.invoices"],
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://identity.xero.com/connect/token");
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from("client-id:client-secret").toString("base64"));
    const body = new URLSearchParams(init.body);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("redirect_uri")).toBe(config.redirectUri);
    expect(body.has("code_verifier")).toBe(false);
  });

  it("sends the verifier when PKCE is on", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { access_token: "a", refresh_token: "r", expires_in: 1800 }));
    await exchangeCode({ ...config, usePkce: true }, "c", "verifier", fetchMock, now);
    expect(new URLSearchParams(fetchMock.mock.calls[0][1].body).get("code_verifier")).toBe("verifier");
  });

  it("maps invalid_grant on refresh to ReauthRequiredError", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(400, { error: "invalid_grant" }));
    await expect(refreshTokenSet(config, "old", fetchMock, now)).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("treats 5xx and network failures as transient", async () => {
    await expect(refreshTokenSet(config, "r", vi.fn().mockResolvedValue(json(503, {})), now)).rejects.toBeInstanceOf(TransientXeroError);
    await expect(refreshTokenSet(config, "r", vi.fn().mockRejectedValue(new Error("ECONNRESET")), now)).rejects.toBeInstanceOf(TransientXeroError);
  });

  it("never puts the response body in an error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(400, { error: "invalid_client", detail: "SENSITIVE-BODY" }));
    const err = await refreshTokenSet(config, "r", fetchMock, now).catch((e) => e);
    expect(err).toBeInstanceOf(XeroRequestError);
    expect(String(err.message)).not.toContain("SENSITIVE");
  });
});

describe("connections", () => {
  it("reads authentication_event_id from the access token", () => {
    const payload = Buffer.from(JSON.stringify({ authentication_event_id: "evt-1" })).toString("base64url");
    expect(authEventIdFromAccessToken(`h.${payload}.s`)).toBe("evt-1");
    expect(authEventIdFromAccessToken("not-a-jwt")).toBeNull();
  });

  it("filters by authEventId and maps the documented fields", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json(200, [{ id: "c1", authEventId: "evt-1", tenantId: "org-1", tenantType: "ORGANISATION", tenantName: "Demo Company (UK)" }]),
    );
    const rows = await listConnections("at", "evt-1", fetchMock);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.xero.com/connections?authEventId=evt-1");
    expect(rows).toEqual([{ id: "c1", authEventId: "evt-1", tenantId: "org-1", tenantType: "ORGANISATION", tenantName: "Demo Company (UK)" }]);
  });

  it("honours Retry-After on 429", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(429, {}, { "retry-after": "42" }));
    const err = await listConnections("at", null, fetchMock).catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfterSeconds).toBe(42);
  });
});
