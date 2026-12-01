import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { createAnthropicProvider } from "@/lib/ai/anthropic";
import { aiMode, liveConfig, usdGbpRate } from "@/lib/ai/config";
import { AiConfigError } from "@/lib/ai/errors";
import { ExtractionInterrupted, extractDocument } from "@/lib/ai/extract";
import type { CallRecord, ExtractionOutcome } from "@/lib/ai/extract";
import { createFixtureProvider, loadFixtureIndex } from "@/lib/ai/fixture";
import { MODEL_LABEL, usdToPence } from "@/lib/ai/pricing";
import { PROMPT_VERSION } from "@/lib/ai/prompt";
import type { ExtractionProvider } from "@/lib/ai/provider";
import { CONFIDENCE_FIELDS } from "@/lib/ai/schema";
import type { Extraction } from "@/lib/ai/schema";
import { NoSpendGuard } from "@/lib/ai/spend";
import type { SpendGuard } from "@/lib/ai/spend";
import { describeProblems, isRealDate } from "@/lib/ai/validate";
import { BANK_HASH_KEY_VERSION, bankHashKeyFromEnv, hashBank, normaliseBank } from "@/lib/crypto/bank";
import { keyringFromEnv, seal } from "@/lib/crypto/secretBox";
import type { Keyring } from "@/lib/crypto/secretBox";
import { sniffFile } from "@/lib/intake/sniff";
import { downloadFile } from "@/lib/storage/invoices";
import { createLedgerGuard } from "./spendLedger";

export type ExtractJobDeps = {
  provider: ExtractionProvider;
  guard: SpendGuard;
  bankHashKey: Buffer;
  keyring: Keyring;
  usdGbpRate: number;
  now?: () => Date;
};

/**
 * Builds the dependencies from the environment. Live mode fails closed: it needs a key, a spending limit
 * and an exchange rate. Fixture mode (the default) never calls a model and is refused in production.
 */
export function defaultExtractDeps(service: SupabaseClient): ExtractJobDeps {
  const base = { bankHashKey: bankHashKeyFromEnv(), keyring: keyringFromEnv() };
  if (aiMode() === "live") {
    const cfg = liveConfig();
    return { ...base, provider: createAnthropicProvider(cfg.apiKey), guard: createLedgerGuard(service, cfg.capUsd), usdGbpRate: cfg.usdGbpRate };
  }
  if (process.env.NODE_ENV === "production") throw new AiConfigError("AI_PROVIDER=fixture is not allowed in production. Set AI_PROVIDER=live.");
  return { ...base, provider: createFixtureProvider(() => loadFixtureIndex()), guard: new NoSpendGuard(), usdGbpRate: usdGbpRate() };
}

type InvoiceRow = { id: string; tenant_id: string; status: string; file_path: string | null; extraction: unknown };

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

async function recordCalls(service: SupabaseClient, tenantId: string, invoiceId: string, calls: CallRecord[], rate: number): Promise<number> {
  // Only calls that were really made (they used tokens) are recorded. Fixture mode records nothing.
  const real = calls.filter((c) => c.usage.inputTokens + c.usage.outputTokens > 0);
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
  }));
  const { error } = await service.from("ai_calls").insert(rows);
  if (error) throw new Error("Could not record AI usage.");
  return rows.reduce((t, r) => t + r.cost_pence, 0);
}

function overallConfidence(e: Extraction): number {
  const values = CONFIDENCE_FIELDS.map((f) => e.confidence[f]);
  return Math.round(values.reduce((t, v) => t + v, 0) / values.length);
}

/** The reading as stored in invoices.extraction: no bank details (those live encrypted elsewhere). */
function storable(e: Extraction, outcome: ExtractionOutcome) {
  const { bank, ...rest } = e;
  return {
    ...rest,
    bank_printed: bank !== null,
    meta: {
      prompt_version: PROMPT_VERSION,
      escalated: outcome.escalated,
      first_pass_problems: outcome.firstPassProblems.map((p) => p.kind),
      final_problems: outcome.problems.map((p) => p.kind),
    },
  };
}

/**
 * Stage 2 of the pipeline: read the document and store what it says. The model only transcribes. This
 * stage does not decide anything: it leaves the invoice at needs_review with no checks, and the checks
 * engine (next stage) decides the real status. Safe to run twice: an invoice already read is skipped.
 */
export async function runExtract(service: SupabaseClient, invoiceId: string, jobTenantId: string, deps: ExtractJobDeps): Promise<void> {
  const { data, error } = await service
    .from("invoices")
    .select("id, tenant_id, status, file_path, extraction")
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) throw new Error("Could not load the invoice.");
  const inv = data as InvoiceRow | null;
  if (!inv || inv.tenant_id !== jobTenantId) throw new Error("Invoice not found for this job.");
  if (inv.extraction !== null) return;
  if (!inv.file_path) throw new Error("The invoice has no stored file.");

  const bytes = await downloadFile(service, inv.file_path);
  const sniff = await sniffFile(bytes);
  if (!sniff.ok) throw new Error("The stored file is no longer readable.");

  const tenantId = inv.tenant_id;
  let outcome: ExtractionOutcome;
  try {
    outcome = await extractDocument({ bytes, mime: sniff.mime, pages: sniff.pages }, { provider: deps.provider, guard: deps.guard, now: deps.now });
  } catch (err) {
    if (err instanceof ExtractionInterrupted) {
      await recordCalls(service, tenantId, inv.id, err.calls, deps.usdGbpRate); // cost already incurred is still recorded
      throw err.cause;
    }
    throw err;
  }

  const costPence = await recordCalls(service, tenantId, inv.id, outcome.calls, deps.usdGbpRate);
  const e = outcome.extraction;
  const event = (type: string, summary: string, extra: Record<string, string | number | boolean | null> = {}) =>
    recordSystemEvent(service, { tenantId, invoiceId: inv.id, type, detail: { summary, ...extra } });

  if (!e) {
    const reason = outcome.declined ? "The AI declined to read this document." : "The document could not be read.";
    await service.from("invoices").update({ status: "needs_review", error: reason, cost_pence: costPence }).eq("id", inv.id).eq("tenant_id", tenantId);
    await event("invoice.extraction_failed", reason, { escalated: outcome.escalated });
    return;
  }

  // Lines, replaced wholesale so a retry never duplicates them.
  await service.from("invoice_lines").delete().eq("invoice_id", inv.id).eq("tenant_id", tenantId);
  if (e.lines.length > 0) {
    const { error: lineError } = await service.from("invoice_lines").insert(
      e.lines.map((l, i) => ({
        tenant_id: tenantId,
        invoice_id: inv.id,
        line_no: i + 1,
        description: l.description,
        quantity: l.quantity,
        unit_amount: l.unit_amount,
        net: l.net,
        vat_rate: l.vat_rate,
        vat: l.net !== null && l.vat_rate !== null ? round2((l.net * l.vat_rate) / 100) : null,
      })),
    );
    if (lineError) throw new Error("Could not save the invoice lines.");
  }

  // Bank details: encrypted, with a keyed hash for later comparison. Never stored in the extraction JSON.
  const bank = e.bank ? normaliseBank(e.bank) : null;
  if (e.bank && bank) {
    const sealed = seal(JSON.stringify(e.bank), `invoice_bank_details:${tenantId}:${inv.id}`, deps.keyring);
    const { error: bankError } = await service.from("invoice_bank_details").upsert(
      {
        invoice_id: inv.id,
        tenant_id: tenantId,
        bank_encrypted: sealed.ciphertext,
        key_version: sealed.keyVersion,
        bank_hash: hashBank(bank.key, deps.bankHashKey),
        hash_key_version: BANK_HASH_KEY_VERSION,
        display: bank.display,
      },
      { onConflict: "invoice_id" },
    );
    if (bankError) throw new Error("Could not save the bank details.");
  }

  const notAnInvoice = e.doc_type === "statement" || e.doc_type === "other";
  const reason = notAnInvoice
    ? "Not an invoice: this looks like a statement or other document."
    : outcome.problems.length > 0
      ? describeProblems(outcome.problems)
      : null;

  const update: Record<string, unknown> = {
    doc_type: e.doc_type,
    supplier_name_raw: e.supplier_name,
    supplier_address: e.supplier_address,
    vat_number: e.vat_number,
    company_number: e.company_number,
    invoice_number: e.invoice_number,
    invoice_date: e.invoice_date && isRealDate(e.invoice_date) ? e.invoice_date : null,
    due_date: e.due_date && isRealDate(e.due_date) ? e.due_date : null,
    po_number: e.po_number,
    payment_terms: e.payment_terms,
    net: e.net,
    vat: e.vat,
    gross: e.gross,
    confidence: overallConfidence(e),
    extraction: storable(e, outcome),
    model_used: outcome.finalModel,
    cost_pence: costPence,
    error: reason,
    // Interim status. The model decides nothing; the checks engine sets the real status in the next stage.
    status: "needs_review",
  };
  if (e.currency && /^[A-Z]{3}$/.test(e.currency)) update.currency = e.currency;

  const { error: updateError } = await service.from("invoices").update(update).eq("id", inv.id).eq("tenant_id", tenantId);
  if (updateError) throw new Error("Could not save the extracted fields.");

  const model = outcome.finalModel ? MODEL_LABEL[outcome.finalModel] : "the AI";
  await event(
    "invoice.extracted",
    outcome.escalated ? `Document read by ${model} after a second attempt.` : `Document read by ${model}.`,
    { model: outcome.finalModel, escalated: outcome.escalated, problems: outcome.problems.length, lines: e.lines.length, cost_pence: costPence },
  );
}
