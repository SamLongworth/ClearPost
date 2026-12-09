/*
  The deployment guard's rules (Week 4 stage B; docs/deployment-checklist.md). Every deployed server is
  checked twice: at build (scripts/deploy-guard.ts, the Vercel build command, so a bad deploy never goes live)
  and at start (instrumentation.ts, so a server whose settings changed after the build refuses to run).

  Messages name the VARIABLE and the rule, never a value. Relative imports only (the guard runs in plain Node).
*/
import { parseKeyring } from "../crypto/secretBox.ts";
import { sentryDsnFrom } from "../observability/sentry.ts";
import { supabaseKeyProblem } from "./supabaseKeys.ts";
import { appEnv, AppEnvError, type AppEnv } from "./appEnv.ts";
import { marketingEnvProblems } from "../marketing/publish.ts";
import { inboundDomain } from "../inbound/address.ts";

type Env = Record<string, string | undefined>;

/** Once a day at 06:00 UTC: the most a free (Hobby) Vercel plan allows. */
export const DAILY_WORKER_SCHEDULE = "0 6 * * *";
/** Every ten minutes: production. Vercel Pro is needed for anything more often than daily. */
export const PRODUCTION_WORKER_SCHEDULE = "*/10 * * * *";

/** The worker's cron schedule being checked: scripts/deploy-guard.mts passes the one in vercel.ts as this input. */
export function workerSchedule(env: Env = process.env): string {
  return env.CLEARPOST_WORKER_SCHEDULE?.trim() || DAILY_WORKER_SCHEDULE;
}

const CRON_FIELD = /^(\*|\d{1,2}(-\d{1,2})?(,\d{1,2}(-\d{1,2})?)*)(\/\d{1,2})?$/;

/** Five fields, digits, ranges, lists and steps only (what Vercel accepts; no names or macros). */
export function isValidCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  return parts.length === 5 && parts.every((p) => CRON_FIELD.test(p));
}

/** At most once a day: a fixed minute and a fixed hour (as Vercel's free plan requires). */
export function runsAtMostDaily(expr: string): boolean {
  const [minute, hour] = expr.trim().split(/\s+/);
  return /^\d{1,2}$/.test(minute ?? "") && /^\d{1,2}$/.test(hour ?? "");
}

function httpsUrl(raw: string | undefined): URL | null {
  if (!raw?.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** The Supabase project ref from https://<ref>.supabase.co, or null. */
export function supabaseRef(rawUrl: string | undefined): string | null {
  const u = httpsUrl(rawUrl);
  const m = u ? /^([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname) : null;
  return m ? m[1] : null;
}

function base64Bytes(raw: string | undefined): number {
  if (!raw?.trim()) return 0;
  return Buffer.from(raw.trim(), "base64").length;
}

export type DeployCheck = { env: AppEnv | null; errors: string[] };

/**
 * Every rule for a deployed server. `phase` "build" also checks the cron schedule and plan (they matter for
 * the deployment itself); "runtime" checks what the running server needs.
 */
export function checkDeployConfig(env: Env = process.env, phase: "build" | "runtime" = "build"): DeployCheck {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);

  // ---------------------------------------------------------------- which environment
  let target: AppEnv | null = null;
  try {
    target = appEnv(env);
  } catch (e) {
    err(e instanceof AppEnvError ? e.message : "CLEARPOST_ENV is invalid.");
  }
  if (target !== null && target !== "staging" && target !== "production") {
    err('CLEARPOST_ENV is not set. Set it to "staging" or "production" in this Vercel project.');
    target = null;
  }
  if (env.NODE_ENV && env.NODE_ENV !== "production") err("NODE_ENV must be production on a deployment (Vercel sets it; do not override it).");
  const vercelEnv = env.VERCEL_ENV?.trim();
  if (target === "production" && vercelEnv && vercelEnv !== "production") {
    err(`CLEARPOST_ENV=production is only allowed on the production deployment, not on a ${vercelEnv} deployment. Set CLEARPOST_ENV=staging for the Preview environment.`);
  }

  // ---------------------------------------------------------------- Supabase
  const ref = supabaseRef(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!ref) err("NEXT_PUBLIC_SUPABASE_URL must be the project's https://<project-ref>.supabase.co address (never a local one).");
  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) err("NEXT_PUBLIC_SUPABASE_ANON_KEY is not set.");
  else {
    const p = supabaseKeyProblem("anon", env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    if (p) err(`NEXT_PUBLIC_SUPABASE_ANON_KEY: ${p}.`);
  }
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) err("SUPABASE_SERVICE_ROLE_KEY is not set.");
  else {
    const p = supabaseKeyProblem("service", env.SUPABASE_SERVICE_ROLE_KEY);
    if (p) err(`SUPABASE_SERVICE_ROLE_KEY: ${p}.`);
  }
  if (env.SUPABASE_SERVICE_ROLE_KEY?.trim() && env.SUPABASE_SERVICE_ROLE_KEY.trim() === env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) {
    err("SUPABASE_SERVICE_ROLE_KEY must be the service role (secret) key, not the anon key.");
  }
  // Staging may say "not-created" (explicitly) until the production project exists; production never may.
  const prodRef = env.CLEARPOST_PRODUCTION_SUPABASE_REF?.trim();
  if (target === "staging" && prodRef === "not-created") {
    // nothing to compare with yet
  } else if (!prodRef || !/^[a-z0-9]{20}$/.test(prodRef)) {
    err(`CLEARPOST_PRODUCTION_SUPABASE_REF must be the production project's 20-character ref, so staging can never point at production${target === "staging" ? ' (or "not-created" until it exists)' : ""}.`);
  } else if (ref && target === "production" && ref !== prodRef) {
    err("NEXT_PUBLIC_SUPABASE_URL is not the production project (CLEARPOST_PRODUCTION_SUPABASE_REF).");
  } else if (ref && target === "staging" && ref === prodRef) {
    err("This staging deployment points at the PRODUCTION Supabase project. Use the staging project.");
  }

  // ---------------------------------------------------------------- the app's own address and secrets
  const base = httpsUrl(env.APP_BASE_URL);
  if (!base || base.pathname !== "/" || base.search || base.hash) err("APP_BASE_URL must be the site's https address with no path (for example https://app.example.com).");
  try {
    parseKeyring(env.ENCRYPTION_KEYS, env.ENCRYPTION_KEY_CURRENT);
  } catch {
    err("ENCRYPTION_KEYS / ENCRYPTION_KEY_CURRENT are missing or invalid (version:base64 of 32 bytes; see .env.example).");
  }
  if (base64Bytes(env.BANK_HASH_KEY) !== 32) err("BANK_HASH_KEY must be 32 random bytes, base64.");
  if ((env.CRON_SECRET?.trim().length ?? 0) < 32) err("CRON_SECRET must be at least 32 random characters.");
  const secrets = [env.CRON_SECRET, env.BANK_HASH_KEY, env.XERO_CLIENT_SECRET, env.POSTMARK_INBOUND_PASSWORD, env.POSTMARK_SERVER_TOKEN].map((s) => s?.trim()).filter(Boolean);
  if (new Set(secrets).size !== secrets.length) err("Each secret must be different: two of CRON_SECRET, BANK_HASH_KEY, XERO_CLIENT_SECRET, POSTMARK_INBOUND_PASSWORD and POSTMARK_SERVER_TOKEN share a value.");

  // ---------------------------------------------------------------- Xero
  if (!env.XERO_CLIENT_ID?.trim() || !env.XERO_CLIENT_SECRET?.trim()) err("XERO_CLIENT_ID and XERO_CLIENT_SECRET must be set (this environment's own Xero app).");
  const redirect = httpsUrl(env.XERO_REDIRECT_URI);
  if (!redirect || redirect.pathname !== "/api/xero/callback" || (base && redirect.origin !== base.origin)) {
    err("XERO_REDIRECT_URI must be APP_BASE_URL followed by /api/xero/callback (https), and registered in this environment's Xero app.");
  }
  const maxConn = Number(env.XERO_MAX_CONNECTIONS ?? "5");
  if (!Number.isInteger(maxConn) || maxConn < 1 || maxConn > 1000) err("XERO_MAX_CONNECTIONS must be a whole number from 1 to 1000.");
  if (env.XERO_POSTING_ENABLED !== undefined && !["true", "false", ""].includes(env.XERO_POSTING_ENABLED.trim())) err('XERO_POSTING_ENABLED must be "true" or "false".');
  if (env.XERO_ALLOW_LIVE_POSTING !== undefined) err("XERO_ALLOW_LIVE_POSTING is no longer used: remove it (live posting is the operator's per-tenant switch).");

  // ---------------------------------------------------------------- AI
  if (env.AI_PROVIDER?.trim().toLowerCase() !== "live") err("AI_PROVIDER must be live on a deployment (fixture mode is for development and tests).");
  if (!env.ANTHROPIC_API_KEY?.trim()) err("ANTHROPIC_API_KEY is not set (this environment's own Anthropic workspace key).");
  const cap = Number(env.AI_SPEND_CAP_USD);
  const tenantCap = Number(env.AI_TENANT_SPEND_CAP_USD);
  if (!(cap > 0)) err("AI_SPEND_CAP_USD must be a positive number of US dollars.");
  if (!(tenantCap > 0)) err("AI_TENANT_SPEND_CAP_USD must be a positive number of US dollars.");
  if (cap > 0 && tenantCap > cap) err("AI_TENANT_SPEND_CAP_USD must not be more than AI_SPEND_CAP_USD.");
  if (target === "staging" && cap > 50) err("AI_SPEND_CAP_USD on staging must be 50 or less (fake data only).");
  const rate = Number(env.USD_GBP_RATE);
  if (!(rate > 0 && rate <= 5)) err("USD_GBP_RATE must be set (for example 0.79).");

  // ---------------------------------------------------------------- email, retention, monitoring
  for (const p of emailEnvProblems(env, target)) err(p);
  for (const p of inboundEnvProblems(env, target)) err(p);
  const retention = env.RETENTION_MODE?.trim();
  if (retention && retention !== "dry-run" && retention !== "delete") err('RETENTION_MODE must be "dry-run" or "delete".');
  if (target === "production" && !retention) err('RETENTION_MODE must be set explicitly in production ("dry-run" or "delete").');
  if (env.SENTRY_DSN?.trim() && !sentryDsnFrom(env).dsn) err("SENTRY_DSN must be an https EU-region DSN (*.de.sentry.io).");
  if (target === "production" && !env.SENTRY_DSN?.trim()) err("SENTRY_DSN must be set in production.");
  if (env.AI_FIXTURE_INDEX !== undefined) err("AI_FIXTURE_INDEX is for development only: remove it.");

  // ---------------------------------------------------------------- the marketing site (production only; staging shows a
  // "staging, draft content" notice instead, so it can be deployed before the company details exist)
  if (target === "production") for (const p of marketingEnvProblems(env)) err(p);

  // ---------------------------------------------------------------- the worker's schedule and the plan
  if (phase === "build") {
    const schedule = workerSchedule(env);
    const paid = env.CLEARPOST_PLAN?.trim() === "paid";
    if (env.CLEARPOST_PLAN?.trim() && !["paid", "free"].includes(env.CLEARPOST_PLAN.trim())) err('CLEARPOST_PLAN must be "free" or "paid".');
    if (!isValidCron(schedule)) err("The worker schedule in vercel.ts must be a five-field cron expression (for example 0 6 * * *).");
    else if (!paid && !runsAtMostDaily(schedule)) {
      err("The worker schedule in vercel.ts runs more than once a day, which needs Vercel Pro. On the free plan use a daily schedule (for example 0 6 * * *), or set CLEARPOST_PLAN=paid after upgrading.");
    }
    if (target === "production") {
      if (!paid) err("Production needs the paid plans (Vercel Pro and Supabase Pro). Upgrade both, then set CLEARPOST_PLAN=paid in the production project.");
      if (schedule !== PRODUCTION_WORKER_SCHEDULE) err(`Production must run the worker every ten minutes: set the schedule in vercel.ts to ${PRODUCTION_WORKER_SCHEDULE} (needs Vercel Pro).`);
    }
  }

  return { env: target, errors };
}

/**
 * Email intake (stage C; docs/inbound-email.md). The three settings come together or not at all; production
 * needs them (email intake is required for launch). The user and password go into Postmark's webhook URL, so
 * they are limited to characters that need no escaping there. Staging and production use different inbound
 * subdomains: staging's must contain "staging", production's must not. Also used by the setup script.
 */
export function inboundEnvProblems(env: Env, target: "staging" | "production" | null): string[] {
  const out: string[] = [];
  const inboundUser = env.POSTMARK_INBOUND_USER?.trim() ?? "";
  const inboundPass = env.POSTMARK_INBOUND_PASSWORD?.trim() ?? "";
  const inboundDomainRaw = env.INBOUND_EMAIL_DOMAIN?.trim() ?? "";
  const inboundSet = [inboundUser, inboundPass, inboundDomainRaw].filter(Boolean).length;
  if (inboundSet > 0 && inboundSet < 3) out.push("POSTMARK_INBOUND_USER, POSTMARK_INBOUND_PASSWORD and INBOUND_EMAIL_DOMAIN must be set together (or none of them, until email intake is set up).");
  if (target === "production" && inboundSet === 0) out.push("Email intake must be set up in production: POSTMARK_INBOUND_USER, POSTMARK_INBOUND_PASSWORD and INBOUND_EMAIL_DOMAIN.");
  if (inboundUser && !/^[A-Za-z0-9_-]{3,64}$/.test(inboundUser)) out.push("POSTMARK_INBOUND_USER must be 3 to 64 letters, digits, - or _ (it goes into the webhook URL).");
  if (inboundPass && !/^[A-Za-z0-9_-]{32,128}$/.test(inboundPass)) out.push("POSTMARK_INBOUND_PASSWORD must be at least 32 random letters and digits (- and _ allowed; it goes into the webhook URL).");
  if (inboundDomainRaw) {
    const d = inboundDomain(inboundDomainRaw);
    if (!d) out.push("INBOUND_EMAIL_DOMAIN must be a plain host name, for example in.example.com (no @, https:// or path).");
    else if (target === "staging" && !d.includes("staging")) out.push('INBOUND_EMAIL_DOMAIN on staging must be the staging inbound subdomain (its name must contain "staging"), never the production one.');
    else if (target === "production" && d.includes("staging")) out.push("INBOUND_EMAIL_DOMAIN in production must not be the staging inbound subdomain.");
  }
  if (env.INBOUND_LIMIT_PER_ADDRESS_PER_HOUR !== undefined && env.INBOUND_LIMIT_PER_ADDRESS_PER_HOUR.trim() !== "") {
    const n = Number(env.INBOUND_LIMIT_PER_ADDRESS_PER_HOUR);
    if (!Number.isInteger(n) || n < 1 || n > 1000) out.push("INBOUND_LIMIT_PER_ADDRESS_PER_HOUR must be a whole number from 1 to 1000.");
  }
  return out;
}

/**
 * Sending email (stage D; docs/notifications.md). "outbox" records emails and sends nothing; "postmark" sends
 * them, and needs the server token and the sender address (on a domain confirmed in Postmark). Production must
 * send: approvers are told about invoices by email. Also used by the setup script.
 */
export function emailEnvProblems(env: Env, target: "staging" | "production" | null): string[] {
  const out: string[] = [];
  const transport = (env.EMAIL_TRANSPORT ?? "outbox").trim() || "outbox";
  if (transport !== "outbox" && transport !== "postmark") out.push('EMAIL_TRANSPORT must be "outbox" or "postmark".');
  if (target === "production" && transport !== "postmark") out.push('EMAIL_TRANSPORT must be "postmark" in production (notification emails are required).');
  // Operator alerts and the daily summary (stage F) go to this address. Required in production.
  const operator = env.OPERATOR_ALERT_EMAIL?.trim() ?? "";
  if (operator && (!/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(operator) || operator.length > 320)) out.push("OPERATOR_ALERT_EMAIL must be a plain email address (yours, for operator alerts).");
  if (target === "production" && !operator) out.push("OPERATOR_ALERT_EMAIL must be set in production, so you hear about stopped jobs, Xero problems and AI spend.");
  const token = env.POSTMARK_SERVER_TOKEN?.trim() ?? "";
  const from = env.POSTMARK_FROM_ADDRESS?.trim() ?? "";
  if (transport === "postmark") {
    if (!/^[A-Za-z0-9-]{20,100}$/.test(token)) out.push("POSTMARK_SERVER_TOKEN must be the Postmark server's API token (Server > API Tokens).");
    if (!/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(from) || from.length > 320) out.push("POSTMARK_FROM_ADDRESS must be a plain email address on your confirmed sending domain, for example notifications@example.com.");
    else if (/@(?:[^@]*\.)?(example\.(com|net|org)|test|invalid|localhost)$/i.test(from)) out.push("POSTMARK_FROM_ADDRESS must be on your real sending domain, not a reserved test domain.");
  }
  return out;
}
