import { NextResponse, type NextRequest } from "next/server";
import { validateLead } from "@/lib/marketing/lead";
import { checkFormToken, clientIp, hashIp } from "@/lib/marketing/leadServer";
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
    5. the insert goes through one database function that only the service role can run.
  No cookies, no analytics. Failures are reported without personal data: never the request, its fields or the error text.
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
    if (body.ok) return page("Thanks, we have your request.", "We will reply to the email address you gave within one working day.", 200);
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

export async function POST(req: NextRequest) {
  const fields = await readFields(req);
  if (!fields) return respond(req, 400, { ok: false, error: "That request could not be read." });

  // Honeypot: look like a success, store nothing.
  if (typeof fields.website === "string" && fields.website.trim() !== "") return respond(req, 200, { ok: true });

  const result = validateLead(fields);
  if (!result.ok) return respond(req, 400, { ok: false, errors: result.errors });

  const token = checkFormToken(fields.token, Date.now());
  if (token !== "ok") {
    const message = token === "expired" ? "This page has been open for a while. Reload it and try again." : "Something went wrong. Reload the page and try again.";
    return respond(req, 400, { ok: false, error: message });
  }

  const ipHash = hashIp(clientIp(req.headers));
  if (!ipHash) return respond(req, 503, { ok: false, error: "The form is not available right now." });

  const { email, erp, erpOther, comment } = result.value;
  try {
    const { data, error } = await createServiceClient().rpc("marketing_submit_lead", {
      p_email: email,
      p_erp: erp,
      p_erp_other: erpOther,
      p_comment: comment,
      p_ip_hash: ipHash,
    });
    if (error) throw new Error(`lead insert failed (${error.code ?? "no code"})`);
    if (data === "rate_limited") return respond(req, 429, { ok: false, error: "Too many requests from your network. Please try again in an hour." });
    return respond(req, 200, { ok: true });
  } catch (e) {
    // Only the failure itself is reported, with no field values; the message above carries a code at most.
    reportServerError(e instanceof Error ? new Error(e.message.replace(/[^\w ()-]/g, "")) : new Error("lead insert failed"));
    return respond(req, 500, { ok: false, error: "Something went wrong and your request was not sent." });
  }
}
