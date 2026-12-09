import { NextResponse, type NextRequest } from "next/server";
import { storedComment, validateLead } from "@/lib/marketing/lead";
import { sendLeadAlert } from "@/lib/marketing/leadAlert";
import { leadLog, writeLeadLog, type LeadStage } from "@/lib/marketing/leadLog";
import { checkFormToken, clientIp, hashIp, leadSecret } from "@/lib/marketing/leadServer";
import { reportServerError } from "@/lib/observability/sentryServer";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/*
  Walkthrough requests from the public landing page (docs/leads.md). Public, so it protects itself:
    1. a hidden field (website) that people never fill: if it is filled the answer is a normal success and nothing
       is stored, so a bot learns nothing;
    2. server-side validation with the same limits as the form and the database (lib/marketing/lead.ts);
    3. a signed timestamp issued when the form was rendered: refused if the form was filled in under 3 seconds or
       is more than 2 hours old;
    4. at most 5 requests per hour per IP, counted in the database by a keyed hash of the address (never the address);
    5. the insert goes through one database function that only the service role can run;
    6. after a save, an optional alert to the owner (lib/marketing/leadAlert.ts: off by default, inactive today).
  No cookies, no analytics. Every refusal and failure is logged on the server with the stage it happened at (and for
  the database, the error's code, message and hint), never the visitor's fields, IP or the error's details
  (lib/marketing/leadLog.ts). The visitor only ever sees the generic text.
  It answers JSON to the page's script, and a short plain page to a plain form post (the no-JavaScript fallback).
*/

const MAX_BODY = 8_000;

type Fields = Record<string, unknown>;

function wantsPage(req: NextRequest): boolean {
  return (req.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
}

function page(title: string, message: string, status: number): NextResponse {
  const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#14181f;line-height:1.5"><h1 style="font-size:1.5rem;font-weight:500">${title}</h1><p>${message}</p><p><a href="/" style="color:#23407a">Back to Clearpost</a></p></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

function respond(req: NextRequest, status: number, body: { ok: boolean; error?: string; errors?: Record<string, string> }, pageMessage?: string): NextResponse {
  if (wantsPage(req)) {
    if (body.ok) return page("Thanks, we have your request.", "We will reply to the email address you gave within 24 hours.", 200);
    const detail = body.errors ? Object.values(body.errors).join(" ") : (pageMessage ?? body.error ?? "Please try again.");
    return page("Your request was not sent", `${detail} Go back and try again.`, status);
  }
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

async function readFields(req: NextRequest): Promise<Fields | null> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return null;
  try {
    if (wantsPage(req)) {
      const text = await req.text();
      if (text.length > MAX_BODY) return null;
      return Object.fromEntries(new URLSearchParams(text));
    }
    const text = await req.text();
    if (text.length > MAX_BODY) return null;
    const json: unknown = JSON.parse(text);
    return json && typeof json === "object" && !Array.isArray(json) ? (json as Fields) : null;
  } catch {
    return null;
  }
}

/** Logs where a request stopped, then answers it. */
function stop(req: NextRequest, stage: LeadStage, status: number, body: { ok: boolean; error?: string; errors?: Record<string, string> }, extra: Parameters<typeof leadLog>[2] = {}): NextResponse {
  writeLeadLog(leadLog(stage, status, extra));
  return respond(req, status, body);
}

export async function POST(req: NextRequest) {
  const fields = await readFields(req);
  if (!fields) return stop(req, "read", 400, { ok: false, error: "That request could not be read." });

  // Honeypot: look like a success, store nothing.
  if (typeof fields.website === "string" && fields.website.trim() !== "") return stop(req, "honeypot", 200, { ok: true });

  // Without the secret nothing can be checked or stored: say the form is unavailable (not "reload the page").
  const unavailable = { ok: false, error: "The form is not available right now." };
  if (!leadSecret()) return stop(req, "secret", 503, unavailable, { reason: "MARKETING_LEAD_SECRET is missing or shorter than 32 characters" });

  const result = validateLead(fields);
  if (!result.ok) return stop(req, "validation", 400, { ok: false, errors: result.errors }, { fields: Object.keys(result.errors) });

  const token = checkFormToken(fields.token, Date.now());
  if (token !== "ok") {
    const message = token === "expired" ? "This page has been open for a while. Reload it and try again." : "Something went wrong. Reload the page and try again.";
    return stop(req, "timestamp", 400, { ok: false, error: message }, { reason: token });
  }

  const ipHash = hashIp(clientIp(req.headers));
  if (!ipHash) return stop(req, "secret", 503, unavailable, { reason: "the IP hash key could not be made" });

  const { email, phone, erp, erpOther, comment } = result.value;
  const notSent = { ok: false, error: "Something went wrong and your request was not sent." };
  let client: ReturnType<typeof createServiceClient>;
  try {
    client = createServiceClient();
  } catch (e) {
    reportServerError(new Error("marketing lead: database client could not be created"));
    return stop(req, "client", 500, notSent, { error: e });
  }
  try {
    const { data, error } = await client.rpc("marketing_submit_lead", { p_email: email, p_erp: erp, p_erp_other: erpOther, p_comment: storedComment(phone, comment), p_ip_hash: ipHash });
    if (error) {
      reportServerError(new Error(`marketing lead: insert failed (${error.code || "no code"})`));
      return stop(req, "database_insert", 500, notSent, { db: error });
    }
    if (data === "rate_limited") return stop(req, "rate_limit", 429, { ok: false, error: "Too many requests from your network. Please try again in an hour." });
    // Optional alert to the owner (off by default, and inactive until an email transport exists). It carries the
    // accounting system only, never changes the visitor's answer, and is logged without any personal detail.
    const alert = await sendLeadAlert({ erp }).catch(() => "failed" as const);
    if (alert === "misconfigured" || alert === "failed" || alert === "no_transport") writeLeadLog(leadLog("alert", 200, { reason: `lead alert: ${alert}` }));
    return respond(req, 200, { ok: true });
  } catch (e) {
    reportServerError(new Error("marketing lead: insert threw"));
    return stop(req, "database_insert", 500, notSent, { error: e });
  }
}
