import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  XERO_AUTHORIZE_URL,
  XERO_CONNECTIONS_URL,
  XERO_REVOCATION_URL,
  XERO_SCOPES,
  XERO_TOKEN_URL,
  type XeroConfig,
} from "./config";
import { RateLimitError, ReauthRequiredError, TransientXeroError, XeroRequestError } from "./errors";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  /** ISO timestamp when the access token expires. */
  accessTokenExpiresAt: string;
  scopes: string[];
};

const TIMEOUT_MS = 20_000;

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** RFC 7636 S256: base64url(sha256(verifier)). */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function statesMatch(expected: string, received: string | null): boolean {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildAuthorizeUrl(
  config: Pick<XeroConfig, "clientId" | "redirectUri" | "usePkce">,
  state: string,
  codeVerifier: string | null,
): string {
  const url = new URL(XERO_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", XERO_SCOPES.join(" "));
  url.searchParams.set("state", state);
  if (config.usePkce && codeVerifier) {
    url.searchParams.set("code_challenge", pkceChallenge(codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.toString();
}

function basicAuth(config: Pick<XeroConfig, "clientId" | "clientSecret">): string {
  return "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
}

async function postForm(fetchImpl: FetchLike, url: string, auth: string, body: URLSearchParams): Promise<Response> {
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TransientXeroError("Could not reach Xero's identity service.");
  }
}

async function readOAuthError(res: Response): Promise<string | null> {
  // Reads only the standard OAuth "error" code. The body itself is never logged or stored.
  try {
    const json = (await res.json()) as { error?: unknown };
    return typeof json.error === "string" ? json.error : null;
  } catch {
    return null;
  }
}

function toTokenSet(json: Record<string, unknown>, now: Date): TokenSet {
  const accessToken = json.access_token;
  const refreshToken = json.refresh_token;
  const expiresIn = Number(json.expires_in);
  if (typeof accessToken !== "string" || typeof refreshToken !== "string" || !Number.isFinite(expiresIn)) {
    throw new XeroRequestError(200, "the token response (missing fields)");
  }
  const scope = typeof json.scope === "string" ? json.scope.split(" ").filter(Boolean) : [];
  return {
    accessToken,
    refreshToken,
    accessTokenExpiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    scopes: scope,
  };
}

async function handleTokenResponse(res: Response, now: Date, context: string): Promise<TokenSet> {
  if (res.ok) return toTokenSet((await res.json()) as Record<string, unknown>, now);
  if (res.status === 429) throw new RateLimitError(Number(res.headers.get("retry-after")) || 60, null);
  if (res.status >= 500) throw new TransientXeroError(`Xero identity service returned HTTP ${res.status}.`);
  const code = await readOAuthError(res);
  if (code === "invalid_grant") throw new ReauthRequiredError();
  throw new XeroRequestError(res.status, context);
}

export async function exchangeCode(
  config: XeroConfig,
  code: string,
  codeVerifier: string | null,
  fetchImpl: FetchLike = fetch,
  now = new Date(),
): Promise<TokenSet> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: config.redirectUri });
  if (config.usePkce && codeVerifier) body.set("code_verifier", codeVerifier);
  const res = await postForm(fetchImpl, XERO_TOKEN_URL, basicAuth(config), body);
  return handleTokenResponse(res, now, "the code exchange");
}

export async function refreshTokenSet(
  config: Pick<XeroConfig, "clientId" | "clientSecret">,
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
  now = new Date(),
): Promise<TokenSet> {
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken });
  const res = await postForm(fetchImpl, XERO_TOKEN_URL, basicAuth(config), body);
  return handleTokenResponse(res, now, "the token refresh");
}

/** Revokes the refresh token, which removes all of this grant's tenant connections in Xero. */
export async function revokeRefreshToken(
  config: Pick<XeroConfig, "clientId" | "clientSecret">,
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const res = await postForm(fetchImpl, XERO_REVOCATION_URL, basicAuth(config), new URLSearchParams({ token: refreshToken }));
  if (!res.ok) throw new XeroRequestError(res.status, "token revocation");
}

/** Reads the authentication_event_id claim. The token came straight from Xero over TLS. */
export function authEventIdFromAccessToken(accessToken: string): string | null {
  const parts = accessToken.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
    return typeof claims.authentication_event_id === "string" ? claims.authentication_event_id : null;
  } catch {
    return null;
  }
}

export type XeroTenantConnection = {
  id: string;
  authEventId: string | null;
  tenantId: string;
  tenantType: string;
  tenantName: string | null;
};

/** The organisations connected in this authorisation (filtered by authEventId when known). */
export async function listConnections(
  accessToken: string,
  authEventId: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<XeroTenantConnection[]> {
  const url = new URL(XERO_CONNECTIONS_URL);
  if (authEventId) url.searchParams.set("authEventId", authEventId);
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TransientXeroError("Could not reach Xero to list connections.");
  }
  if (res.status === 429) throw new RateLimitError(Number(res.headers.get("retry-after")) || 60, res.headers.get("x-rate-limit-problem"));
  if (!res.ok) throw new XeroRequestError(res.status, "the connections list");
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    authEventId: typeof r.authEventId === "string" ? r.authEventId : null,
    tenantId: String(r.tenantId),
    tenantType: String(r.tenantType),
    tenantName: typeof r.tenantName === "string" ? r.tenantName : null,
  }));
}
