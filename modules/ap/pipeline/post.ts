import "server-only";
import { queueNotification } from "@/modules/notifications/notify";
import { isProduction } from "@/lib/env/appEnv";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { detectMime } from "@/lib/intake/sniff";
import { PersistenceError } from "@/lib/jobs/errors";
import { downloadFile, ownFilePath } from "@/lib/storage/invoices";
import { XeroApi } from "@/lib/xero/api";
import { FAILURE_REASON } from "@/lib/xero/bill";
import type { FailureCode, PostableInvoice, PostableLine } from "@/lib/xero/bill";
import { tokenDeps } from "@/lib/xero/connection";
import { RateLimitError, ReauthRequiredError, XeroWaitError } from "@/lib/xero/errors";
import { postToXero } from "@/lib/xero/posting";
import type { PostResult, XeroClient } from "@/lib/xero/posting";
import { getAccessToken } from "@/lib/xero/tokens";

/*
  Stage 4 of the pipeline (Week 3): posting an approved invoice to Xero as a draft bill with its document
  attached. lib/xero/posting.ts decides what to send and when to stop; this job loads the invoice, saves
  every checkpoint the moment it happens (the Xero document id first of all), and records the outcome.

  - Nothing is sent unless XERO_POSTING_ENABLED=true on the server (off by default; the founder turns it on
    for the live demo-company run). Until then the job waits and the invoice says why.
  - Only an invoice that is approved (or already posting, when a job is retried) is touched.
  - Xero not connected, or needing reconnection: the job waits (XeroWaitError) without using an attempt.
  - Rate limited: the connection is paused until Xero's Retry-After, and the job waits that long.
  - A failure that a person must fix: the invoice is failed with a plain reason; Xero's own text is kept
    for admins and approvers only (xero_postings.xero_message) and never written to events or logs.
  - The worker's dead-letter step (lib/jobs/queue.ts) fails the invoice if attempts run out.
*/

export type PostJobDeps = {
  /** XERO_POSTING_ENABLED=true. Off by default: until then posting jobs wait and nothing is sent to Xero. */
  enabled: boolean;
  clientFor: (conn: { id: string; tenantId: string; xeroTenantId: string }) => XeroClient;
  /**
   * Whether this tenant may post to a real (non-demo) Xero organisation, given its operator-set switch
   * (tenants.live_posting_enabled, migration 0034). Otherwise only a demo company is posted to.
   */
  liveAllowed: (tenantSwitchOn: boolean) => boolean;
  baseUrl: string | null;
  loadFile: (path: string) => Promise<Uint8Array>;
};

/**
 * Live posting (to a non-demo organisation) needs the tenant's switch, which only an operator can turn on
 * (set_live_posting), AND the production service (CLEARPOST_ENV=production): staging and developer machines
 * never post to a real organisation, whatever the switch says. NODE_ENV is not enough: staging also runs
 * with NODE_ENV=production. Replaces XERO_ALLOW_LIVE_POSTING (decision 11).
 */
export function liveAllowedFor(tenantSwitchOn: boolean, env: Record<string, string | undefined> = process.env): boolean {
  return tenantSwitchOn === true && isProduction(env);
}

/** XERO_POSTING_ENABLED must be exactly "true". */
export function postingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.XERO_POSTING_ENABLED === "true";
}

export function defaultPostDeps(service: SupabaseClient): PostJobDeps {
  return {
    enabled: postingEnabled(),
    clientFor: (conn) => {
      const deps = tokenDeps(service);
      return new XeroApi({ xeroTenantId: conn.xeroTenantId, getAccessToken: (force) => getAccessToken(conn.id, conn.tenantId, deps, force) });
    },
    liveAllowed: (on) => liveAllowedFor(on),
    baseUrl: process.env.APP_BASE_URL ?? null,
    loadFile: (path) => downloadFile(service, path),
  };
}

const WAIT_SWITCHED_OFF = "Waiting: posting to Xero is switched off on this server. Nothing has been sent to Xero.";
const WAIT_NOT_CONNECTED = "Waiting for Xero: connect Xero in Settings and posting will continue by itself.";
const WAIT_REAUTH = "Waiting for Xero: reconnect Xero in Settings and posting will continue by itself.";

type InvoiceRow = {
  id: string;
  tenant_id: string;
  status: string;
  doc_type: string;
  supplier_id: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  // Null when no currency was read (migration 0021 allows it): posting stops with a plain reason (review Tier 2, T2.9).
  currency: string | null;
  net: number | string | null;
  vat: number | string | null;
  gross: number | string | null;
  nominal_suggested: string | null;
  tax_type_suggested: string | null;
  tracking_suggested: { category?: string; option?: string } | null;
  file_path: string | null;
  error: string | null;
};

type PostingRow = { invoice_id: string; attempt: number; state: string; xero_document_id: string | null };

const num = (v: number | string | null) => (v === null ? null : Number(v));

async function setPosting(service: SupabaseClient, invoiceId: string, values: Record<string, unknown>) {
  const { error } = await service.from("xero_postings").update(values).eq("invoice_id", invoiceId);
  if (error) throw new PersistenceError("the posting state", error.code);
}

async function setInvoice(service: SupabaseClient, inv: InvoiceRow, values: Record<string, unknown>) {
  const { error } = await service.from("invoices").update(values).eq("id", inv.id).eq("tenant_id", inv.tenant_id);
  if (error) throw new PersistenceError("the invoice", error.code);
}

/** Records a failure a person must deal with. Xero's own text goes to xero_postings only. */
export async function failPosting(
  service: SupabaseClient,
  inv: { id: string; tenant_id: string },
  failure: { code: FailureCode; reason: string; xeroMessage?: string | null },
): Promise<void> {
  const { data: changed, error } = await service
    .from("invoices")
    .update({ status: "failed", error: failure.reason.slice(0, 1000) })
    .eq("id", inv.id)
    .eq("tenant_id", inv.tenant_id)
    .in("status", ["approved", "posting"])
    .select("id");
  if (error) throw new PersistenceError("the invoice", error.code);
  if (!changed?.length) return; // posted, sent back or already failed meanwhile: leave it as it is
  const { error: pErr } = await service
    .from("xero_postings")
    .update({ state: "failed", failure_code: failure.code, failure_reason: failure.reason.slice(0, 500), xero_message: failure.xeroMessage?.slice(0, 300) ?? null })
    .eq("invoice_id", inv.id);
  if (pErr) throw new PersistenceError("the posting state", pErr.code);
  await recordSystemEvent(service, {
    tenantId: inv.tenant_id,
    invoiceId: inv.id,
    type: "invoice.posting_failed",
    detail: { summary: `Posting to Xero failed: ${failure.reason}`.slice(0, 300), code: failure.code, xero_message: !!failure.xeroMessage },
  });
  // Tell admins and approvers (stage D). Never Xero's own text: the email only points at the invoice.
  try {
    await queueNotification(service, { tenantId: inv.tenant_id, kind: "posting_failed", key: `${inv.id}:${Date.now()}`, payload: { invoiceId: inv.id } });
  } catch {
    console.error("could not queue the posting-failed email");
  }
}

/** Waits for a person without using an attempt; the reason shows on the invoice meanwhile. */
async function wait(service: SupabaseClient, inv: InvoiceRow, message: string): Promise<never> {
  if (inv.error !== message) {
    await setInvoice(service, inv, { error: message });
    await recordSystemEvent(service, { tenantId: inv.tenant_id, invoiceId: inv.id, type: "invoice.posting_waiting", detail: { summary: message } });
  }
  throw new XeroWaitError(message);
}

export async function runPost(service: SupabaseClient, invoiceId: string, tenantId: string, deps: PostJobDeps): Promise<void> {
  const { data: invData, error: invErr } = await service
    .from("invoices")
    .select("id, tenant_id, status, doc_type, supplier_id, invoice_number, invoice_date, due_date, currency, net, vat, gross, nominal_suggested, tax_type_suggested, tracking_suggested, file_path, error")
    .eq("id", invoiceId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (invErr) throw new PersistenceError("the invoice", invErr.code, "load");
  const inv = invData as InvoiceRow | null;
  // Sent back, rejected, already posted or failed meanwhile: nothing to do.
  if (!inv || (inv.status !== "approved" && inv.status !== "posting")) return;

  // The server-wide switch, checked before anything else touches Xero.
  if (!deps.enabled) return wait(service, inv, WAIT_SWITCHED_OFF);

  const { data: postData, error: postErr } = await service.from("xero_postings").select("invoice_id, attempt, state, xero_document_id").eq("invoice_id", inv.id).maybeSingle();
  if (postErr) throw new PersistenceError("the posting state", postErr.code, "load");
  const posting = postData as PostingRow | null;
  if (!posting || posting.state === "failed") return; // not requested, or waiting for a person to retry

  const { data: conn, error: connErr } = await service
    .from("connections")
    .select("id, status, external_org_id, rate_limited_until")
    .eq("tenant_id", inv.tenant_id)
    .eq("provider", "xero")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (connErr) throw new PersistenceError("the Xero connection", connErr.code, "load");
  if (!conn || !conn.external_org_id) return wait(service, inv, WAIT_NOT_CONNECTED);
  if (conn.status === "needs_reauth") return wait(service, inv, WAIT_REAUTH);
  if (conn.status !== "connected") return wait(service, inv, WAIT_NOT_CONNECTED);
  if (conn.rate_limited_until && new Date(conn.rate_limited_until).getTime() > Date.now()) {
    throw new RateLimitError(Math.ceil((new Date(conn.rate_limited_until).getTime() - Date.now()) / 1000), "paused");
  }

  const { data: supplier } = inv.supplier_id
    ? await service.from("suppliers").select("xero_contact_id").eq("id", inv.supplier_id).eq("tenant_id", inv.tenant_id).maybeSingle()
    : { data: null };
  const contactId = (supplier as { xero_contact_id: string | null } | null)?.xero_contact_id ?? null;
  if (!inv.supplier_id || !inv.invoice_date || !inv.nominal_suggested || inv.gross === null || !inv.file_path || !inv.currency?.trim()) {
    return failPosting(service, inv, { code: "incomplete", reason: FAILURE_REASON.incomplete() });
  }
  if (!contactId) return failPosting(service, inv, { code: "contact_missing", reason: FAILURE_REASON.contact_missing() });

  const { data: lineData, error: lineErr } = await service
    .from("invoice_lines")
    .select("line_no, description, quantity, unit_amount, net, vat, nominal, tax_type, tracking")
    .eq("invoice_id", inv.id)
    .eq("tenant_id", inv.tenant_id)
    .order("line_no");
  if (lineErr) throw new PersistenceError("the invoice lines", lineErr.code, "load");
  const lines: PostableLine[] = (lineData ?? []).map((l) => ({
    description: l.description,
    quantity: num(l.quantity),
    unitAmount: num(l.unit_amount),
    net: num(l.net),
    vat: num(l.vat),
    nominal: l.nominal,
    taxType: l.tax_type,
    tracking: l.tracking,
  }));
  const postable: PostableInvoice = {
    id: inv.id,
    docType: inv.doc_type === "credit_note" ? "credit_note" : "invoice",
    invoiceNumber: inv.invoice_number,
    invoiceDate: inv.invoice_date,
    dueDate: inv.due_date,
    currency: (inv.currency ?? "").trim(),
    net: num(inv.net) ?? 0,
    vat: num(inv.vat) ?? 0,
    gross: num(inv.gross) as number,
    contactId,
    nominal: inv.nominal_suggested,
    taxType: inv.tax_type_suggested,
    tracking: inv.tracking_suggested,
    lines,
  };

  if (inv.status === "approved") await setInvoice(service, inv, { status: "posting", error: null });
  else if (inv.error) await setInvoice(service, inv, { error: null });
  if (posting.state === "queued") await setPosting(service, inv.id, { state: "working" });

  // The tenant's operator-set live posting switch, read on every attempt (turning it off applies at once).
  const { data: tenantRow, error: tErr } = await service.from("tenants").select("live_posting_enabled").eq("id", inv.tenant_id).single();
  if (tErr) throw new PersistenceError("the tenant", tErr.code, "load");
  const liveSwitch = tenantRow?.live_posting_enabled === true;

  const xeroType = postable.docType === "credit_note" ? "ACCPAYCREDIT" : "ACCPAY";
  let result: PostResult;
  try {
    result = await postToXero(
      postable,
      { attempt: posting.attempt, documentId: posting.xero_document_id, attached: posting.state === "attached" || posting.state === "done" },
      {
        api: deps.clientFor({ id: conn.id, tenantId: inv.tenant_id, xeroTenantId: conn.external_org_id }),
        allowLive: deps.liveAllowed(liveSwitch),
        baseUrl: deps.baseUrl,
        loadFile: async () => {
          // Only the invoice's own file ("<tenant>/<invoice>").
          if (!ownFilePath(inv.tenant_id, inv.id, inv.file_path)) throw new Error("The stored document path is not this invoice's own.");
          const bytes = await deps.loadFile(inv.file_path);
          const mime = detectMime(bytes);
          if (!mime) throw new Error("The stored document is not a PDF, PNG or JPEG.");
          return { bytes, mime };
        },
        saveDocument: async (documentId, how) => {
          // Saved the moment Xero returns it, so a retry continues with this document and never makes another.
          await setPosting(service, inv.id, { state: "created", xero_document_id: documentId, xero_type: xeroType, adopted: how === "adopted" });
          await setInvoice(service, inv, { xero_invoice_id: documentId });
          await recordSystemEvent(service, {
            tenantId: inv.tenant_id,
            invoiceId: inv.id,
            type: how === "created" ? "invoice.xero_draft_created" : "invoice.xero_draft_adopted",
            detail: { summary: how === "created" ? "Draft bill created in Xero" : "Existing draft bill in Xero matched to this invoice", xero_document_id: documentId },
          });
        },
        saveAttached: async () => {
          await setPosting(service, inv.id, { state: "attached" });
          await recordSystemEvent(service, { tenantId: inv.tenant_id, invoiceId: inv.id, type: "invoice.attachment_added", detail: { summary: "Document attached to the bill in Xero" } });
        },
      },
    );
  } catch (err) {
    if (err instanceof RateLimitError) {
      await service.from("connections").update({ rate_limited_until: new Date(Date.now() + err.retryAfterSeconds * 1000).toISOString() }).eq("id", conn.id);
      throw err;
    }
    if (err instanceof ReauthRequiredError) return wait(service, inv, WAIT_REAUTH);
    throw err; // transient: the job retries, continuing from the saved checkpoint
  }

  if (result.kind === "failed") return failPosting(service, inv, result);

  await setPosting(service, inv.id, { state: "done", failure_code: null, failure_reason: null, xero_message: null });
  await setInvoice(service, inv, { status: "posted", xero_invoice_id: result.documentId, posted_at: new Date().toISOString(), error: null });
  await recordSystemEvent(service, {
    tenantId: inv.tenant_id,
    invoiceId: inv.id,
    type: "invoice.posted_to_xero",
    detail: { summary: "Posted to Xero as a draft bill", xero_document_id: result.documentId, adopted: result.adopted },
  });
}

/** Called by the worker when a posting job has used up its attempts. */
export async function failExhaustedPosting(service: SupabaseClient, invoiceId: string, tenantId: string): Promise<void> {
  await failPosting(service, { id: invoiceId, tenant_id: tenantId }, { code: "retries_exhausted", reason: FAILURE_REASON.retries_exhausted() });
}
