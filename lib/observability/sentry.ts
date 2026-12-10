/*
  Server error reporting to Sentry (Week 4 stage A3; brief section 9). Errors only, and almost nothing about them:

    - no personal data, no request data (headers, cookies, query strings, bodies), no user, no local
      variables, no source lines, no breadcrumbs;
    - no tracing and no session replay (this is the server SDK; replay does not exist here, and no
      sample rate is set, so no transactions are ever created);
    - nothing from document content, bank details or tokens: every event is rebuilt by scrubEvent() from
      an allow-list (error type, a redacted message for our own error types only, and stack frames
      without code), so anything a library adds is dropped rather than filtered;
    - only an EU-region DSN (*.de.sentry.io) is accepted; anything else and Sentry stays off.

  Configured by SENTRY_DSN (and optionally SENTRY_ENVIRONMENT). Without SENTRY_DSN nothing is sent.
*/
import type { ErrorEvent, Exception, StackFrame } from "@sentry/node";

export type DsnCheck = { dsn: string; reason?: undefined } | { dsn: null; reason: string };

/** The DSN to use, or why Sentry stays off. Only https DSNs in Sentry's EU region (*.de.sentry.io). */
export function sentryDsnFrom(env: Record<string, string | undefined> = process.env): DsnCheck {
  const raw = env.SENTRY_DSN?.trim();
  if (!raw) return { dsn: null, reason: "SENTRY_DSN is not set" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { dsn: null, reason: "SENTRY_DSN is not a valid URL" };
  }
  if (url.protocol !== "https:") return { dsn: null, reason: "SENTRY_DSN must use https" };
  if (!url.hostname.endsWith(".de.sentry.io")) return { dsn: null, reason: "SENTRY_DSN must be an EU-region DSN (*.de.sentry.io)" };
  return { dsn: raw };
}

/** Our own error types, whose messages are written to carry no document content, bank details or keys. */
const SAFE_MESSAGE_TYPES = new Set(["PersistenceError"]);
/** Tags kept from what Next.js or the SDK sets; everything else is dropped. */
const SAFE_TAGS = new Set(["runtime", "routerKind", "routeType", "renderSource", "revalidateReason"]);

/**
 * Belt and braces on the few strings we keep: removes anything that looks like an email address, a
 * token or key, a URL query, or an account number, sort code or IBAN.
 */
export function redactText(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[token]")
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g, "[iban]")
    .replace(/\b\d{2}[-\s]\d{2}[-\s]\d{2}\b/g, "[sort code]")
    .replace(/\d{6,}/g, "[number]")
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}\b/g, "[key]")
    .replace(/\?[^\s"']*/g, "?[query]");
}

function scrubFrame(f: StackFrame): StackFrame {
  // Location only: no source lines (context_line, pre/post_context), no local variables (vars), no absolute path.
  const frame: StackFrame = {};
  if (f.filename) frame.filename = redactText(f.filename);
  if (f.module) frame.module = f.module;
  if (f.function) frame.function = f.function;
  if (typeof f.lineno === "number") frame.lineno = f.lineno;
  if (typeof f.colno === "number") frame.colno = f.colno;
  if (typeof f.in_app === "boolean") frame.in_app = f.in_app;
  return frame;
}

function scrubException(e: Exception): Exception {
  const type = e.type ?? "Error";
  const out: Exception = { type };
  out.value = SAFE_MESSAGE_TYPES.has(type) && e.value ? redactText(e.value) : "[message removed]";
  if (e.mechanism) out.mechanism = { type: e.mechanism.type, handled: e.mechanism.handled };
  if (e.stacktrace?.frames) out.stacktrace = { frames: e.stacktrace.frames.map(scrubFrame) };
  return out;
}

/**
 * beforeSend: rebuilds the event from an allow-list. Anything not copied here (request, user, extra,
 * contexts, breadcrumbs, message, transaction, server_name, logentry, debug_meta, sdk details...) is dropped.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent | null {
  if (event.type !== undefined) return null; // only plain error events, never transactions or others
  const values = event.exception?.values;
  if (!values?.length) return null; // a bare message could carry anything
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(event.tags ?? {})) {
    if (SAFE_TAGS.has(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) tags[k] = redactText(String(v));
  }
  const out: ErrorEvent = {
    type: undefined,
    exception: { values: values.map(scrubException) },
    tags,
  };
  if (event.event_id) out.event_id = event.event_id;
  if (event.timestamp) out.timestamp = event.timestamp;
  if (event.level) out.level = event.level;
  if (event.platform) out.platform = event.platform;
  if (event.environment) out.environment = event.environment;
  if (event.release) out.release = event.release;
  if (event.fingerprint) out.fingerprint = event.fingerprint.map(redactText);
  return out;
}

/** The SDK options: errors only, every collection switch off, every event scrubbed. */
export function sentryOptions(dsn: string, env: Record<string, string | undefined> = process.env) {
  return {
    dsn,
    // CLEARPOST_ENV (staging or production) tells deployments apart; NODE_ENV is "production" on both.
    environment: env.SENTRY_ENVIRONMENT || env.CLEARPOST_ENV || env.NODE_ENV || "production",
    // No tracing: no sample rate or sampler, so no transactions or spans are ever created.
    tracesSampleRate: undefined,
    tracesSampler: undefined,
    sendClientReports: false,
    attachStacktrace: false,
    includeLocalVariables: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event: ErrorEvent) => scrubEvent(event),
    beforeSendTransaction: () => null,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
  };
}
