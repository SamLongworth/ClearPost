import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Server-side helpers for the walkthrough form: the signed timestamp that proves a form was rendered a moment ago,
// and the keyed hash of a visitor's IP address (the address itself is never stored). Both keys are derived from one
// secret, MARKETING_LEAD_SECRET (32 characters or more). Without it the form cannot be submitted and says so.

export const MIN_FILL_MS = 3_000; // faster than this is a script, not a person
export const MAX_AGE_MS = 2 * 60 * 60_000; // a form older than two hours is stale

export function leadSecret(env: Record<string, string | undefined> = process.env): string | null {
  const s = env.MARKETING_LEAD_SECRET?.trim();
  return s && s.length >= 32 ? s : null;
}

function key(secret: string, purpose: "timestamp" | "ip"): Buffer {
  return createHmac("sha256", secret).update(`clearpost-marketing-lead:${purpose}`).digest();
}

function sign(secret: string, issuedAt: number): string {
  return createHmac("sha256", key(secret, "timestamp")).update(String(issuedAt)).digest("base64url");
}

/** The token a rendered form carries: when it was issued, signed. Empty when no secret is configured. */
export function issueFormToken(now: number, env: Record<string, string | undefined> = process.env): string {
  const secret = leadSecret(env);
  return secret ? `${now}.${sign(secret, now)}` : "";
}

export type TokenCheck = "ok" | "too_fast" | "expired" | "invalid";

export function checkFormToken(token: unknown, now: number, env: Record<string, string | undefined> = process.env): TokenCheck {
  const secret = leadSecret(env);
  if (!secret || typeof token !== "string") return "invalid";
  const m = /^(\d{10,16})\.([A-Za-z0-9_-]{20,64})$/.exec(token);
  if (!m) return "invalid";
  const issuedAt = Number(m[1]);
  const expected = Buffer.from(sign(secret, issuedAt));
  const given = Buffer.from(m[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "invalid";
  const age = now - issuedAt;
  if (age < 0) return "invalid";
  if (age < MIN_FILL_MS) return "too_fast";
  if (age > MAX_AGE_MS) return "expired";
  return "ok";
}

/** HMAC-SHA256 of the address, hex. Not reversible without the secret, and different for every secret. */
export function hashIp(ip: string, env: Record<string, string | undefined> = process.env): string | null {
  const secret = leadSecret(env);
  return secret ? createHmac("sha256", key(secret, "ip")).update(ip).digest("hex") : null;
}

/** The visitor's address as the platform reports it (Vercel sets x-forwarded-for). */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

/** The token for a form being rendered now. */
export function newFormToken(): string {
  return issueFormToken(Date.now());
}
