// Server-side log lines for the walkthrough endpoint (app/api/marketing/lead/route.ts): which stage refused or failed
// a request, and for a database failure the error's code, message and hint, so a broken form can be diagnosed from
// the server logs. Never logged: the visitor's email, accounting system, comment, IP address or its hash, and never a
// database error's "details" (Postgres puts the failing row there, which would include the email). Anything in a
// message that looks like an email or IP address is replaced as well. The visitor only ever sees the generic text.

export type LeadStage =
  | "read" // the body could not be read
  | "honeypot" // the hidden field was filled: answered as a success, nothing stored
  | "validation" // a field failed validation (only the field names are logged)
  | "secret" // MARKETING_LEAD_SECRET is missing or too short
  | "timestamp" // the signed timestamp was missing, forged, too fast or expired
  | "client" // the database client could not be created (settings)
  | "database_insert" // marketing_submit_lead returned an error
  | "rate_limit" // 5 an hour from this IP hash
  | "alert"; // the optional alert to the owner could not be sent (the visitor still saw success)

export type DbError = { code?: string | null; message?: string | null; hint?: string | null; details?: string | null };

export type LeadLog = {
  event: "marketing_lead";
  stage: LeadStage;
  outcome: "refused" | "failed";
  status: number;
  reason?: string;
  fields?: string[];
  db?: { code: string | null; message: string | null; hint: string | null };
};

const EMAIL = /[^\s@'"(),<>]+@[^\s@'"(),<>]+\.[^\s@'"(),<>]+/g;
const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
// IPv6: a compressed address (with "::", optionally ending in an IPv4 part) or all eight groups; never a clock
// time such as 10:42:18.
const IPV6 = /(?:\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?::(?:(?:[0-9a-f]{1,4}:)*\d{1,3}(?:\.\d{1,3}){3}\b|[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*\b)?|\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b/gi;

/** A message safe to log: no email or IP address, at most 300 characters. */
export function scrub(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.replace(EMAIL, "[email]").replace(IPV6, "[ip]").replace(IPV4, "[ip]").slice(0, 300);
}

/** The log record for one refused or failed request. */
export function leadLog(stage: LeadStage, status: number, extra: { reason?: string; fields?: string[]; db?: DbError | null; error?: unknown } = {}): LeadLog {
  const failed = stage === "secret" || stage === "client" || stage === "database_insert" || stage === "alert";
  const record: LeadLog = { event: "marketing_lead", stage, outcome: failed ? "failed" : "refused", status };
  if (extra.reason) record.reason = scrub(extra.reason) ?? undefined;
  if (extra.fields?.length) record.fields = extra.fields;
  if (extra.db) record.db = { code: extra.db.code ?? null, message: scrub(extra.db.message), hint: scrub(extra.db.hint) };
  else if (extra.error !== undefined) record.db = { code: null, message: scrub(extra.error instanceof Error ? extra.error.message : String(extra.error)), hint: null };
  return record;
}

/** Writes the record: failures as errors (they need fixing), refusals as warnings (the form did its job). */
export function writeLeadLog(record: LeadLog, out: Pick<Console, "error" | "warn"> = console): void {
  const line = `[marketing-lead] ${JSON.stringify(record)}`;
  if (record.outcome === "failed") out.error(line);
  else out.warn(line);
}
