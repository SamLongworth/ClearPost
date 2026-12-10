/*
  What a Supabase API key looks like, so a wrong one is caught before it is deployed. A key that does not
  match the right shape is the commonest setup mistake (a secret pasted where the publishable key goes, a
  truncated paste, a key from another project), and the symptom is every sign-in failing with HTTP 401.

    publishable (public) key:  "sb_publishable_..."   or a legacy JWT whose role is "anon"
    secret (server) key:       "sb_secret_..."        or a legacy JWT whose role is "service_role"

  Returns a plain-English problem, or null if the shape is fine. Never includes the value. Relative imports
  only (used by the build-time deployment guard and by scripts/vercel-env-setup.mts).
*/
export type KeyKind = "anon" | "service";

function jwtRole(value: string): string | null {
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { role?: unknown };
    return typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

export function supabaseKeyProblem(kind: KeyKind, raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  const label = kind === "anon" ? "publishable (anon)" : "secret (service role)";
  if (!value) return `the ${label} key is empty`;
  if (/\s/.test(value)) return `the ${label} key contains a space or line break (a bad paste)`;
  if (value.startsWith("sb_publishable_")) return kind === "anon" ? (value.length >= 30 ? null : "the publishable key looks cut short") : "this is the PUBLISHABLE key, but the SECRET key is needed here";
  if (value.startsWith("sb_secret_")) return kind === "service" ? (value.length >= 30 ? null : "the secret key looks cut short") : "this is the SECRET key, but the PUBLISHABLE key is needed here";
  const role = jwtRole(value);
  if (role === null) return `the ${label} key is not in a recognised format (expected ${kind === "anon" ? "sb_publishable_..." : "sb_secret_..."}, or a legacy key starting eyJ)`;
  if (kind === "anon" && role !== "anon") return `this legacy key has the role "${role}", but the "anon" key is needed here`;
  if (kind === "service" && role !== "service_role") return `this legacy key has the role "${role}", but the "service_role" key is needed here`;
  return null;
}
