import "server-only";
import { isDeployment } from "@/lib/env/appEnv";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { createAnthropicProvider } from "@/lib/ai/anthropic";
import { aiMode, appLiveConfig, usdGbpRate } from "@/lib/ai/config";
import { AiConfigError, AiRequestError } from "@/lib/ai/errors";
import { ExtractionInterrupted, extractDocument } from "@/lib/ai/extract";
import type { CallRecord, ExtractionOutcome } from "@/lib/ai/extract";
import { createFixtureProvider, loadFixtureIndex } from "@/lib/ai/fixture";
import { MODEL_LABEL, usdToPence } from "@/lib/ai/pricing";
import { PROMPT_VERSION } from "@/lib/ai/prompt";
import type { ExtractionProvider } from "@/lib/ai/provider";
import { lineRow, within } from "@/lib/ai/lines";
import { redactBankText } from "@/lib/ai/redact";
import { CONFIDENCE_FIELDS } from "@/lib/ai/schema";
import type { Extraction } from "@/lib/ai/schema";
import { NoSpendGuard } from "@/lib/ai/spend";
import type { SpendGuard } from "@/lib/ai/spend";
import { MAX_AMOUNT, describeProblems, isRealDate, lineBasis } from "@/lib/ai/validate";
import type { LineBasis } from "@/lib/ai/validate";
import { BANK_HASH_KEY_VERSION, bankHashKeyFromEnv, hashBank, normaliseBank } from "@/lib/crypto/bank";
import { keyringFromEnv, seal } from "@/lib/crypto/secretBox";
import type { Keyring } from "@/lib/crypto/secretBox";
import { sniffFile } from "@/lib/intake/sniff";
import { PersistenceError } from "@/lib/jobs/errors";
import { downloadFile } from "@/lib/storage/invoices";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { createLedgerGuard } from "./spendLedger";

/** Hard ceiling on paid model calls for one invoice, whatever happens: two full reads. */
export const MAX_PAID_CALLS_PER_INVOICE = 4;

export type ExtractJobDeps = {
  provider: ExtractionProvider;
  /** The spending guard for this tenant's calls. */
  guardFor: (tenantId: string) => SpendGuard;
  bankHashKey: Buffer;
  keyring: Keyring;
  usdGbpRate: number;
  now?: () => Date;
};

export { PersistenceError, lineRow };

/** Postgres errors that will fail the same way however often they are retried (bad data, not a bad moment). */
const PERMANENT_DB_CODES = new Set(["22001", "22003", "22007", "22008", "22021", "22P02", "22P05", "23502", "23514", "54000"]);

/**
 * Builds the dependencies from the environment. Live mode fails closed: it needs a key, a global and a
 * per-tenant spending limit, and an exchange rate. Fixture mode (the default) never calls a model and is
 * refused in production.
 */
export function defaultExtractDeps(service: SupabaseClient): ExtractJobDeps {
  const base = { bankHashKey: bankHashKeyFromEnv(), keyring: keyringFromEnv() };
  if (aiMode() === "live") {
    const cfg = appLiveConfig();
    return {
      ...base,
      provider: createAnthropicProvider(cfg.apiKey),
      guardFor: (tenantId) => createLedgerGuard(service, tenantId, { globalUsd: cfg.capUsd, tenantUsd: cfg.tenantCapUsd }),
      usdGbpRate: cfg.usdGbpRate,
    };
  }
  if (process.env.NODE_ENV === "production" || isDeployment()) throw new AiConfigError("AI_PROVIDER=fixture is not allowed on a deployment. Set AI_PROVIDER=live.");
  return { ...base, provider: createFixtureProvider(() => loadFixtureIndex()), guardFor: () => new NoSpendGuard(), usdGbpRate: usdGbpRate() };
}

type InvoiceRow = { id: string; tenant_id: string; status: string; file_path: string | null; extraction: StoredExtraction | null };

/** The reading as stored in invoices.extraction: no bank details, and bank details removed from free text. */
export type StoredExtraction = Omit<Extraction, "bank"> & {
  bank_printed: boolean;
  meta: { prompt_version: string; escalated: boolean; first_pass_problems: string[]; final_problems: string[]; line_basis: LineBasis; reason: string | null; final_model: string | null };
};


export async function recordCalls(service: SupabaseClient, tenantId: string, invoiceId: string, calls: CallRecord[], rate: number): Promise<number> {
  // Calls that really happened (they used tokens) or may have been billed without a reply (estimated).
  // Fixture mode records nothing.
  const real = calls.filter((c) => c.usage.inputTokens + c.usage.outputTokens > 0 || c.costIsEstimate);
  if (real.length === 0) return 0;
  const rows = real.map((c) => ({
    tenant_id: tenantId,
    invoice_id: invoiceId,
    purpose: c.purpose,
    model: c.model,
    input_tokens: c.usage.inputTokens,
    output_tokens: c.usage.outputTokens,
    cache_read_tokens: c.usage.cacheReadTokens,
    cache_write_tokens: c.usage.cacheWriteTokens,
    latency_ms: c.latencyMs,
    cost_usd: c.costUsd,
    usd_gbp_rate: rate,
    cost_pence: usdToPence(c.costUsd, rate),
    outcome: c.outcome,
    cost_is_estimate: c.costIsEstimate,
    response_model: c.responseModel,
    stop_reason: c.stopReason,
  }));
  const tickets = real.map((c) => c.ticketId).filter((t): t is string => t !== null);
  if (tickets.length > 0) {
    // Records the calls and releases their spending reservations in one transaction.
    const { error } = await service.rpc("ai_record_calls", { p_rows: rows, p_reservations: tickets });
    if (error) throw new PersistenceError("AI usage", error.code);
  } else {
    const { error } = await service.from("ai_calls").insert(rows);
    if (error) throw new PersistenceError("AI usage", error.code);
  }
  return rows.reduce((t, r) => t + r.cost_pence, 0);
}

function overallConfidence(e: { confidence: Record<string, number> }): number {
  const values = CONFIDENCE_FIELDS.map((f) => e.confidence[f] ?? 0);
  return Math.round(values.reduce((t, v) => t + v, 0) / values.length);
}

function storable(e: Extraction, outcome: ExtractionOutcome, reason: string | null): StoredExtraction {
  const { bank, ...rest } = e;
  return {
    ...rest,
    payment_terms: redactBankText(rest.payment_terms),
    supplier_address: redactBankText(rest.supplier_address),
    po_number: redactBankText(rest.po_number),
    lines: rest.lines.map((l) => ({ ...l, description: redactBankText(l.description) })),
    bank_printed: bank !== null,
    meta: {
      prompt_version: PROMPT_VERSION,
      escalated: outcome.escalated,
      first_pass_problems: outcome.firstPassProblems.map((p) => p.kind),
      final_problems: outcome.problems.map((p) => p.kind),
      line_basis: lineBasis(e),
      reason,
      final_model: outcome.finalModel,
    },
  };
}


/**
 * Stage 2 of the pipeline: read the document and store what it says. The model only transcribes. This
 * stage decides nothing: it leaves the invoice at needs_review with no checks, and the checks engine (next
 * stage) decides the real status.
 *
 * It runs in two phases so a failure can never cause paid re-reads:
 *   A. read (paid): record the calls, store the encrypted bank details, then checkpoint the reading in
 *      invoices.extraction while the invoice is still `extracting`.
 *   B. apply (free): write lines and fields from the checkpointed reading and move to needs_review.
 * A retry after a failure in B repeats only B. Bad values that can never be stored end the invoice at
 * needs_review with a reason instead of failing for ever. No invoice is ever sent to the model more than
 * MAX_PAID_CALLS_PER_INVOICE times.
 */
export async function runExtract(service: SupabaseClient, invoiceId: string, jobTenantId: string, deps: ExtractJobDeps): Promise<void> {
  const { data, error } = await service.from("invoices").select("id, tenant_id, status, file_path, extraction").eq("id", invoiceId).maybeSingle();
  if (error) throw new PersistenceError("the invoice", error.code);
  const inv = data as InvoiceRow | null;
  if (!inv || inv.tenant_id !== jobTenantId) throw new Error("Invoice not found for this job.");
  const tenantId = inv.tenant_id;

  const event = (type: string, summary: string, extra: Record<string, string | number | boolean | null> = {}) =>
    recordSystemEvent(service, { tenantId, invoiceId: inv.id, type, detail: { summary, ...extra } });
  const stopAtReview = async (reason: string, type: string, extra: Record<string, string | number | boolean | null> = {}) => {
    const { error: e } = await service.from("invoices").update({ status: "needs_review", error: reason }).eq("id", inv.id).eq("tenant_id", tenantId);
    if (e) throw new PersistenceError("the invoice status", e.code);
    await event(type, reason, extra);
  };

  if (inv.extraction !== null) {
    if (inv.status === "extracting") await apply(service, inv.id, tenantId, inv.extraction, stopAtReview, event);
    return; // already read (and applied)
  }

  // Phase A: read. Never more than MAX_PAID_CALLS_PER_INVOICE paid calls for one invoice, over all attempts.
  const { count: paidCalls, error: countError } = await service.from("ai_calls").select("id", { count: "exact", head: true }).eq("invoice_id", inv.id);
  if (countError) throw new PersistenceError("AI usage", countError.code);
  if ((paidCalls ?? 0) >= MAX_PAID_CALLS_PER_INVOICE) {
    await stopAtReview(`Reading stopped: this document has already been sent to the AI ${paidCalls} times without a usable result.`, "invoice.extraction_failed", { paid_calls: paidCalls ?? 0 });
    return;
  }

  if (!inv.file_path) throw new Error("The invoice has no stored file.");
  const bytes = await downloadFile(service, inv.file_path);
  const sniff = await sniffFile(bytes);
  if (!sniff.ok) {
    await stopAtReview("The stored file can no longer be read.", "invoice.extraction_failed");
    return;
  }

  let outcome: ExtractionOutcome;
  try {
    outcome = await extractDocument({ bytes, mime: sniff.mime, pages: sniff.pages }, { provider: deps.provider, guard: deps.guardFor(tenantId), now: deps.now });
  } catch (err) {
    if (err instanceof ExtractionInterrupted) {
      await recordCalls(service, tenantId, inv.id, err.calls, deps.usdGbpRate); // cost already incurred is always recorded
      // The provider refused the request itself (for example a file it cannot accept): retrying cannot help.
      if (err.reason instanceof AiRequestError && [400, 413, 415, 422].includes(err.reason.status)) {
        await stopAtReview("The AI provider could not accept this file. Check that it opens, or upload a clearer copy.", "invoice.extraction_failed", { provider_status: err.reason.status });
        return;
      }
      throw err.reason;
    }
    throw err;
  }

  const costPence = await recordCalls(service, tenantId, inv.id, outcome.calls, deps.usdGbpRate);
  const e = outcome.extraction;
  if (!e) {
    const reason = outcome.declined ? "The AI declined to read this document." : "The document could not be read.";
    const { error: u } = await service.from("invoices").update({ status: "needs_review", error: reason, cost_pence: costPence }).eq("id", inv.id).eq("tenant_id", tenantId);
    if (u) throw new PersistenceError("the invoice status", u.code);
    await event("invoice.extraction_failed", reason, { escalated: outcome.escalated });
    return;
  }

  // Bank details: encrypted, with a keyed hash for later comparison. Never stored in the extraction JSON.
  const bank = e.bank ? normaliseBank(e.bank) : null;
  if (e.bank && bank) {
    const sealed = seal(JSON.stringify(e.bank), `invoice_bank_details:${tenantId}:${inv.id}`, deps.keyring);
    const { error: bankError } = await service.from("invoice_bank_details").upsert(
      { invoice_id: inv.id, tenant_id: tenantId, bank_encrypted: sealed.ciphertext, key_version: sealed.keyVersion, bank_hash: hashBank(bank.key, deps.bankHashKey), hash_key_version: BANK_HASH_KEY_VERSION, display: bank.display },
      { onConflict: "invoice_id" },
    );
    if (bankError) throw new PersistenceError("the bank details", bankError.code);
  }

  const notAnInvoice = e.doc_type === "statement" || e.doc_type === "other";
  const reason = notAnInvoice ? "Not an invoice: this looks like a statement or other document." : outcome.problems.length > 0 ? describeProblems(outcome.problems) : null;
  const stored = storable(e, outcome, reason);

  // Checkpoint: the paid part is done. From here on a retry never calls the model again.
  const { error: cpError } = await service
    .from("invoices")
    .update({ extraction: stored, model_used: outcome.finalModel, cost_pence: costPence })
    .eq("id", inv.id)
    .eq("tenant_id", tenantId);
  if (cpError) throw new PersistenceError("the reading", cpError.code);

  await apply(service, inv.id, tenantId, stored, stopAtReview, event);
}

export const NOT_AN_INVOICE_REASON = "Not an invoice: the emailed document looks like a statement or other document, so it was dropped.";

/**
 * Drops an emailed document the reading flow says is not an invoice. The model's reading is only an input:
 * this code decides. The invoice row is closed (rejected, marked discarded, hidden from the queue, search and
 * metrics) and kept only because the audit trail and AI cost records refer to it; its file and any bank
 * details read from it are deleted now. Safe to repeat: each step is skipped once done.
 */
async function discardNotInvoice(
  service: SupabaseClient,
  invoiceId: string,
  tenantId: string,
  docType: string,
  event: (type: string, summary: string, extra?: Record<string, string | number | boolean | null>) => Promise<void>,
): Promise<void> {
  const { error: bankError } = await service.from("invoice_bank_details").delete().eq("invoice_id", invoiceId).eq("tenant_id", tenantId);
  if (bankError) throw new PersistenceError("the bank details", bankError.code);
  // The file is kept for 30 days (decided 11 December 2026), so an admin can open the document and restore it if it
  // was really an invoice (restore_dropped_invoice, migration 0052). The daily retention job deletes it after that.
  const now = new Date().toISOString();
  const { data: closed, error } = await service
    .from("invoices")
    .update({ status: "rejected", discarded_at: now, discard_reason: NOT_AN_INVOICE_REASON, error: NOT_AN_INVOICE_REASON, doc_type: docType })
    .eq("id", invoiceId)
    .eq("tenant_id", tenantId)
    .eq("status", "extracting")
    .select("id");
  if (error) throw new PersistenceError("the invoice status", error.code);
  if (!closed?.length) return;
  await event("invoice.discarded", "Dropped: the emailed document is not an invoice (it looks like a statement or other document). Nothing was created for approval. An admin can restore it within 30 days under Settings, Email intake.", { doc_type: docType });
}

/** Phase B: write lines and fields from the stored reading. Free, and safe to repeat. */
async function apply(
  service: SupabaseClient,
  invoiceId: string,
  tenantId: string,
  s: StoredExtraction,
  stopAtReview: (reason: string, type: string, extra?: Record<string, string | number | boolean | null>) => Promise<void>,
  event: (type: string, summary: string, extra?: Record<string, string | number | boolean | null>) => Promise<void>,
): Promise<void> {
  const permanent = async (code: string | null) => {
    await stopAtReview("Some values on this document could not be stored. Check the document and enter the figures manually.", "invoice.extraction_failed", { database_code: code });
  };

  // An EMAILED document that is not an invoice (a statement, remittance, letter...) is dropped: nothing is left
  // for approval. An uploaded one still goes to review, because a person chose to upload it.
  // A document an admin restored is an invoice by their decision: never dropped again, and treated as an invoice.
  let docType = s.doc_type;
  if (s.doc_type === "statement" || s.doc_type === "other") {
    const { data: src, error: srcError } = await service.from("invoices").select("source, restored_at").eq("id", invoiceId).eq("tenant_id", tenantId).single();
    if (srcError) throw new PersistenceError("the invoice", srcError.code, "load");
    if (src.restored_at) docType = "invoice";
    else if (src.source === "email") return discardNotInvoice(service, invoiceId, tenantId, s.doc_type, event);
  }

  const { error: delError } = await service.from("invoice_lines").delete().eq("invoice_id", invoiceId).eq("tenant_id", tenantId);
  if (delError) throw new PersistenceError("the invoice lines", delError.code);
  if (s.lines.length > 0) {
    const { error: lineError } = await service
      .from("invoice_lines")
      .insert(s.lines.map((l, i) => ({ tenant_id: tenantId, invoice_id: invoiceId, line_no: i + 1, ...lineRow(l, s.meta.line_basis) })));
    if (lineError) {
      if (lineError.code && PERMANENT_DB_CODES.has(lineError.code)) return permanent(lineError.code);
      throw new PersistenceError("the invoice lines", lineError.code);
    }
  }

  const update: Record<string, unknown> = {
    doc_type: docType,
    supplier_name_raw: s.supplier_name,
    supplier_address: s.supplier_address,
    vat_number: s.vat_number,
    company_number: s.company_number,
    invoice_number: s.invoice_number,
    invoice_date: s.invoice_date && isRealDate(s.invoice_date) ? s.invoice_date : null,
    due_date: s.due_date && isRealDate(s.due_date) ? s.due_date : null,
    po_number: s.po_number,
    payment_terms: s.payment_terms,
    net: within(s.net, MAX_AMOUNT),
    vat: within(s.vat, MAX_AMOUNT),
    gross: within(s.gross, MAX_AMOUNT),
    // Never assumed: a currency that was not printed or not read stays null, and the checks engine sends it to review.
    currency: s.currency && /^[A-Z]{3}$/.test(s.currency) ? s.currency : null,
    confidence: overallConfidence(s),
    error: s.meta.reason,
    // Interim status. The model decides nothing; the checks engine sets the real status in the next stage.
    status: "needs_review",
  };
  const { error: updateError } = await service.from("invoices").update(update).eq("id", invoiceId).eq("tenant_id", tenantId);
  if (updateError) {
    if (updateError.code && PERMANENT_DB_CODES.has(updateError.code)) return permanent(updateError.code);
    throw new PersistenceError("the extracted fields", updateError.code);
  }

  const model = s.meta.final_model && s.meta.final_model in MODEL_LABEL ? MODEL_LABEL[s.meta.final_model as keyof typeof MODEL_LABEL] : "the AI";
  await event("invoice.extracted", s.meta.escalated ? `Document read by ${model} after a second attempt.` : `Document read by ${model}.`, {
    model: s.meta.final_model,
    escalated: s.meta.escalated,
    problems: s.meta.final_problems.length,
    lines: s.lines.length,
    line_basis: s.meta.line_basis,
  });

  // Next stage: supplier matching, coding and the checks engine decide the real status.
  await enqueueJob(service, { tenantId, type: "invoice.check", payload: { invoiceId }, idempotencyKey: `invoice.check:${invoiceId}` });
}
