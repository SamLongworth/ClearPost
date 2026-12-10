/*
  The variables for a STAGING Vercel project, and how they are sent (scripts/vercel-env-setup.mts).
  Pure logic, so it is unit-tested without Vercel: which variables are fixed, which are asked for, which are
  generated, and how each is passed to the Vercel CLI.

  Secrets never appear in a command line (it would show in process lists and shell history): each value goes to
  the CLI on its standard input. Relative imports only (the script runs in plain Node).
*/
import { randomBytes } from "node:crypto";

export type Spec = { name: string; sensitive: boolean };

/** Fixed staging values. None is secret. */
export function fixedValues(baseUrl: string): Record<string, string> {
  return {
    CLEARPOST_ENV: "staging",
    CLEARPOST_PLAN: "free",
    CLEARPOST_PRODUCTION_SUPABASE_REF: "not-created",
    APP_BASE_URL: baseUrl,
    XERO_REDIRECT_URI: `${baseUrl}/api/xero/callback`,
    ENCRYPTION_KEY_CURRENT: "1",
    XERO_USE_PKCE: "false",
    XERO_MAX_CONNECTIONS: "5",
    XERO_POSTING_ENABLED: "true",
    AI_PROVIDER: "live",
    AI_SPEND_CAP_USD: "20",
    AI_TENANT_SPEND_CAP_USD: "5",
    USD_GBP_RATE: "0.79",
    EMAIL_TRANSPORT: "outbox",
    RETENTION_MODE: "dry-run",
    // The marketing site: published on staging (with its "staging, draft content" notice), served at the same
    // address, and every flagged claim off until it is true (docs/LANDING_REDESIGN.md section 5).
    MARKETING_PUBLISHED: "true",
    NEXT_PUBLIC_SITE_URL: baseUrl,
    MARKETING_LIVE_INTAKE: "false",
    MARKETING_ICO_REGISTERED: "false",
    MARKETING_PI_INSURANCE: "false",
  };
}

/** Asked for, in this order. `hidden` values are typed or pasted without being shown. */
export const PROMPTED: { name: string; label: string; hidden: boolean; sensitive: boolean }[] = [
  { name: "NEXT_PUBLIC_SUPABASE_URL", label: "Supabase Project URL (https://<ref>.supabase.co)", hidden: false, sensitive: false },
  { name: "NEXT_PUBLIC_SUPABASE_ANON_KEY", label: "Supabase publishable (anon) key", hidden: true, sensitive: false },
  { name: "SUPABASE_SERVICE_ROLE_KEY", label: "Supabase secret (service role) key", hidden: true, sensitive: true },
  { name: "ANTHROPIC_API_KEY", label: "Anthropic staging key", hidden: true, sensitive: true },
  { name: "XERO_CLIENT_ID", label: "Xero client id", hidden: false, sensitive: false },
  { name: "XERO_CLIENT_SECRET", label: "Xero client secret", hidden: true, sensitive: true },
];

/**
 * Email intake (stage C), set on their own with `npm run vercel:env:inbound` so the full script (which makes new
 * encryption keys) never has to run again. The password is yours: the same value goes into Postmark's webhook
 * URL, so it is typed or pasted here (hidden, twice), never generated or shown.
 */
export const INBOUND_PROMPTED: { name: string; label: string; hidden: boolean; sensitive: boolean }[] = [
  { name: "INBOUND_EMAIL_DOMAIN", label: "Inbound email domain for STAGING (for example in-staging.getclearpost.co.uk)", hidden: false, sensitive: false },
  { name: "POSTMARK_INBOUND_USER", label: "Webhook user name (letters, digits, - or _; for example postmark)", hidden: false, sensitive: false },
  { name: "POSTMARK_INBOUND_PASSWORD", label: "Webhook password (32+ random letters and digits; the same one you will put in Postmark)", hidden: true, sensitive: true },
];

/**
 * Sending email (stage D), set on their own with `npm run vercel:env:email`. EMAIL_TRANSPORT becomes postmark;
 * the server token is typed or pasted (hidden) and sent as a secret.
 */
export const EMAIL_PROMPTED: { name: string; label: string; hidden: boolean; sensitive: boolean }[] = [
  { name: "POSTMARK_FROM_ADDRESS", label: "Sender address (on your confirmed Postmark domain, for example notifications@getclearpost.co.uk)", hidden: false, sensitive: false },
  { name: "POSTMARK_SERVER_TOKEN", label: "Postmark server API token (Clearpost Staging > API Tokens)", hidden: true, sensitive: true },
  { name: "OPERATOR_ALERT_EMAIL", label: "Your address for operator alerts and the daily summary (on your own domain until Postmark approves you)", hidden: false, sensitive: false },
];

/** The webhook URL to give Postmark, with the password left as a placeholder (it is never printed). */
export function inboundWebhookUrl(baseUrl: string, user: string): string {
  const u = new URL("/api/intake/postmark", baseUrl);
  return `${u.protocol}//${user}:<your webhook password>@${u.host}${u.pathname}`;
}

/** Fresh random secrets, made here and sent straight to Vercel: never printed, never saved. */
export function generatedSecrets(random: (n: number) => Buffer = randomBytes): Record<string, string> {
  const key = () => random(32).toString("base64");
  return { ENCRYPTION_KEYS: `1:${key()}`, BANK_HASH_KEY: key(), CRON_SECRET: key(), MARKETING_LEAD_SECRET: key() };
}

/**
 * The generated secrets that must never be replaced once they exist (security review, finding 10): replacing
 * ENCRYPTION_KEYS or BANK_HASH_KEY makes every stored Xero connection and encrypted bank detail unreadable and
 * stops verified bank accounts matching. Changing a key is a rotation (a new key version alongside the old),
 * never a rerun of this script.
 */
export const GENERATED_NAMES = ["ENCRYPTION_KEYS", "BANK_HASH_KEY", "CRON_SECRET", "MARKETING_LEAD_SECRET"] as const;

/** The variable names in `vercel env ls` output (its table's first column). */
export function envNamesFromList(output: string): Set<string> {
  const names = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]{2,})\s/.exec(line);
    if (m) names.add(m[1]);
  }
  return names;
}

/** Only the generated secrets that do not exist yet. Those that exist are kept exactly as they are. */
export function secretsToGenerate(existing: Set<string>, random: (n: number) => Buffer = randomBytes): { values: Record<string, string>; kept: string[] } {
  const all = generatedSecrets(random);
  const values: Record<string, string> = {};
  const kept: string[] = [];
  for (const name of GENERATED_NAMES) {
    if (existing.has(name)) kept.push(name);
    else values[name] = all[name];
  }
  return { values, kept };
}

/** What each name is sent as: secrets are Sensitive (unreadable afterwards), plain settings are not. */
export function specsFor(values: Record<string, string>): Spec[] {
  const secretNames = new Set(["SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY", "XERO_CLIENT_SECRET", "ENCRYPTION_KEYS", "BANK_HASH_KEY", "CRON_SECRET", "MARKETING_LEAD_SECRET", "POSTMARK_INBOUND_PASSWORD", "POSTMARK_SERVER_TOKEN"]);
  return Object.keys(values).map((name) => ({ name, sensitive: secretNames.has(name) }));
}

/** The staging address: https, a host, nothing after it. Returns it without a trailing slash, or null. */
export function normaliseBaseUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Arguments for `vercel env add` (after the CLI itself). The value is NOT here: it goes on stdin. */
export function addArgs(spec: Spec): string[] {
  return ["env", "add", spec.name, "--environment", "production,preview", spec.sensitive ? "--sensitive" : "--no-sensitive", "--force", "--yes"];
}

export type Runner = (args: string[], stdin: string) => { status: number | null; error?: string };

/** Sends every variable, one CLI call each, stopping at the first failure. Returns the names set. */
export function sendAll(values: Record<string, string>, run: Runner): { set: string[]; failed: { name: string; why: string } | null } {
  const set: string[] = [];
  for (const spec of specsFor(values)) {
    const r = run(addArgs(spec), values[spec.name]);
    if (r.status !== 0) return { set, failed: { name: spec.name, why: r.error ?? `the Vercel CLI exited with code ${r.status}` } };
    set.push(spec.name);
  }
  return { set, failed: null };
}
