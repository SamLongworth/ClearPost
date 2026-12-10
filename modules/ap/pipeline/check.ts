import "server-only";
import { isDeployment } from "@/lib/env/appEnv";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { CodingInterrupted, createAnthropicCodingProvider, createFixtureCodingProvider, suggestNominalWithAi } from "@/lib/ai/coding";
import type { CodingProvider } from "@/lib/ai/coding";
import { aiMode, appLiveConfig, usdGbpRate } from "@/lib/ai/config";
import { AiConfigError } from "@/lib/ai/errors";
import { loadFixtureIndex } from "@/lib/ai/fixture";
import { NoSpendGuard } from "@/lib/ai/spend";
import type { SpendGuard } from "@/lib/ai/spend";
import { assessInvoice } from "@/lib/checks/assess";
import type { StoredInvoice, StoredLine, TenantFacts } from "@/lib/checks/assess";
import type { HistoryRow, RuleRow } from "@/lib/checks/coding";
import { DUPLICATE_DATE_WINDOW_DAYS, normNumber, type LedgerInvoice } from "@/lib/checks/engine";
import { normaliseName } from "@/lib/checks/supplierMatch";
import type { Coding } from "@/lib/checks/types";
import { BANK_HASH_KEY_VERSION } from "@/lib/crypto/bank";
import { accountsOnFile, type OnFile, type StoredAccount } from "@/lib/checks/bankRanking";
import { PersistenceError } from "@/lib/jobs/errors";
import type { StoredExtraction } from "./extract";
import { recordCalls } from "./extract";
import { createLedgerGuard } from "./spendLedger";

/*
  Stage 3 of the pipeline (Day 4): supplier matching, coding suggestions and the checks engine, which
  set the invoice's real status. Every decision here is made by code (lib/checks). The only model call
  is the optional AI coding step, constrained to the tenant's own active expense accounts, recorded in
  ai_calls with its cost, and checkpointed on the invoice so a retry never pays for it twice.
  The job only acts on an invoice that extraction has left at needs_review and that has not been checked
  yet, so it can never overwrite a person's decision.
*/

export type CheckJobDeps = {
  codingProvider: CodingProvider;
  guardFor: (tenantId: string) => SpendGuard;
  usdGbpRate: number;
  now?: () => Date;
};

const NO_AI_CODE = "The AI found no suitable account in your chart.";

export function defaultCheckDeps(service: SupabaseClient): CheckJobDeps {
  if (aiMode() === "live") {
    const cfg = appLiveConfig();
    return {
      codingProvider: createAnthropicCodingProvider(cfg.apiKey),
      guardFor: (tenantId) => createLedgerGuard(service, tenantId, { globalUsd: cfg.capUsd, tenantUsd: cfg.tenantCapUsd }),
      usdGbpRate: cfg.usdGbpRate,
    };
  }
  if (process.env.NODE_ENV === "production" || isDeployment()) throw new AiConfigError("AI_PROVIDER=fixture is not allowed on a deployment. Set AI_PROVIDER=live.");
  let index: ReturnType<typeof loadFixtureIndex> | null = null;
  return {
    codingProvider: createFixtureCodingProvider((docKey) => {
      index ??= loadFixtureIndex();
      return docKey ? (index[docKey]?.nominal ?? null) : null;
    }),
    guardFor: () => new NoSpendGuard(),
    usdGbpRate: usdGbpRate(),
  };
}

type InvoiceRow = {
  id: string;
  tenant_id: string;
  status: string;
  doc_type: string | null;
  extraction: StoredExtraction | null;
  supplier_name_raw: string | null;
  vat_number: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  currency: string | null;
  net: number | string | null;
  vat: number | string | null;
  gross: number | string | null;
  file_sha256: string | null;
  checked_at: string | null;
  coding_source: string | null;
  coding_confidence: number | null;
  coding_reason: string | null;
  nominal_suggested: string | null;
  tax_type_suggested: string | null;
  cost_pence: number | string | null;
  created_at: string;
};

const num = (v: number | string | null): number | null => (v === null || v === undefined ? null : Number(v));

async function must<T>(p: PromiseLike<{ data: T | null; error: { code?: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new PersistenceError(what, error.code, "load");
  return (data ?? []) as T;
}

export async function runCheck(service: SupabaseClient, invoiceId: string, jobTenantId: string, deps: CheckJobDeps): Promise<void> {
  const { data, error } = await service
    .from("invoices")
    .select("id, tenant_id, status, doc_type, extraction, supplier_name_raw, vat_number, invoice_number, invoice_date, currency, net, vat, gross, file_sha256, checked_at, coding_source, coding_confidence, coding_reason, nominal_suggested, tax_type_suggested, cost_pence, created_at")
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) throw new PersistenceError("the invoice", error.code);
  const inv = data as InvoiceRow | null;
  if (!inv || inv.tenant_id !== jobTenantId) throw new Error("Invoice not found for this job.");
  // Only an invoice waiting for its first check. Never one a person has acted on, or one already checked.
  if (inv.status !== "needs_review" || inv.checked_at !== null || inv.extraction === null) return;
  const tenantId = inv.tenant_id;
  const now = deps.now?.() ?? new Date();

  // ---- the tenant's facts (one tenant only)
  const [suppliers, chart, taxRates, rules, history, lineRows, settings, invoiceBank, supplierBanks, earlierRows] = await Promise.all([
    must<{ id: string; name: string; tax_number: string | null; active: boolean; default_tax_type: string | null; xero_bank_unreadable: boolean }[]>(
      service.from("suppliers").select("id, name, tax_number, active, default_tax_type, xero_bank_unreadable").eq("tenant_id", tenantId).limit(10_000), "suppliers"),
    must<{ code: string | null; name: string; class: string | null; status: string; tax_type: string | null }[]>(
      service.from("nominal_accounts").select("code, name, class, status, tax_type").eq("tenant_id", tenantId).limit(5_000), "the chart of accounts"),
    must<{ tax_type: string; name: string; effective_rate: number | string | null; status: string; can_apply_to_expenses: boolean | null }[]>(
      service.from("tax_rates").select("tax_type, name, effective_rate, status, can_apply_to_expenses").eq("tenant_id", tenantId), "tax rates"),
    must<{ supplier_id: string | null; match_text: string | null; nominal: string; tax_type: string | null }[]>(
      service.from("coding_rules").select("supplier_id, match_text, nominal, tax_type").eq("tenant_id", tenantId).eq("active", true).limit(5_000), "coding rules"),
    must<{ supplier_id: string; nominal: string; tax_type: string; uses: number }[]>(
      service.from("supplier_coding_history").select("supplier_id, nominal, tax_type, uses").eq("tenant_id", tenantId).limit(50_000), "coding history"),
    must<{ id: string; description: string | null; net: number | string | null; vat_rate: number | string | null; vat: number | string | null }[]>(
      service.from("invoice_lines").select("id, description, net, vat_rate, vat").eq("invoice_id", inv.id).eq("tenant_id", tenantId).order("line_no"), "invoice lines"),
    service.from("tenant_settings").select("auto_ready_confidence").eq("tenant_id", tenantId).maybeSingle(),
    service.from("invoice_bank_details").select("bank_hash, hash_key_version").eq("invoice_id", inv.id).eq("tenant_id", tenantId).maybeSingle(),
    must<{ supplier_id: string; bank_hash: string; hash_key_version: number; source: string; status: string; xero_changed_at: string | null; change_acknowledged_at: string | null }[]>(
      service.from("supplier_bank_accounts").select("supplier_id, bank_hash, hash_key_version, source, status, xero_changed_at, change_acknowledged_at").eq("tenant_id", tenantId).neq("status", "superseded").limit(50_000), "supplier bank accounts"),
    must<{ id: string; supplier_id: string | null; supplier_name_raw: string | null; invoice_number: string | null; gross: number | string | null; invoice_date: string | null; doc_type: string | null; bank_printed: unknown }[]>(
      service.from("invoices").select("id, supplier_id, supplier_name_raw, invoice_number, gross, invoice_date, doc_type, bank_printed:extraction->bank_printed").eq("tenant_id", tenantId).neq("id", inv.id).neq("status", "rejected").lt("created_at", inv.created_at).order("created_at", { ascending: false }).limit(2_000), "earlier invoices"),
  ]);
  if (settings.error) throw new PersistenceError("tenant settings", settings.error.code, "load");
  if (invoiceBank.error) throw new PersistenceError("the bank details", invoiceBank.error.code, "load");

  const invHash = invoiceBank.data?.bank_hash ?? null;
  const invHashVersion = invoiceBank.data?.hash_key_version ?? BANK_HASH_KEY_VERSION;
  const historyRows = new Map<string, HistoryRow[]>();
  for (const h of history) historyRows.set(h.supplier_id, [...(historyRows.get(h.supplier_id) ?? []), { nominal: h.nominal, taxType: h.tax_type, uses: h.uses }]);
  // Ranked: admin-verified accounts above Xero-sourced ones (lib/checks/bankRanking.ts).
  const storedAccounts: StoredAccount[] = supplierBanks.map((b) => ({ supplierId: b.supplier_id, hash: b.bank_hash, hashKeyVersion: b.hash_key_version, status: b.status, source: b.source, xeroChangedAt: b.xero_changed_at, acknowledgedAt: b.change_acknowledged_at }));
  const onFileCache = new Map<string, OnFile>();
  const onFile = (id: string) => {
    if (!onFileCache.has(id)) onFileCache.set(id, accountsOnFile(storedAccounts, id, invHashVersion, now));
    return onFileCache.get(id)!;
  };
  const unreadableInXero = new Set(suppliers.filter((s) => s.xero_bank_unreadable).map((s) => s.id));

  // Besides the recent ones above, the earlier invoices that could be this one's duplicate wherever they are in the
  // organisation's history: the same invoice number, or the same total within the date window (finding 7: a
  // window of the most recent 2,000 missed older copies).
  const candidateRows = await duplicateCandidates(service, tenantId, inv);
  const seen = new Set(earlierRows.map((e) => e.id));
  const allEarlier = [...earlierRows, ...candidateRows.filter((e) => !seen.has(e.id))];
  const earlier: LedgerInvoice[] = allEarlier.map((e) => ({
    id: e.id,
    supplierKey: e.supplier_id ? `sup:${e.supplier_id}` : `raw:${normaliseName(e.supplier_name_raw ?? "")}`,
    altKeys: e.supplier_id && normaliseName(e.supplier_name_raw ?? "") ? [`raw:${normaliseName(e.supplier_name_raw ?? "")}`] : [],
    invoiceNumber: e.invoice_number,
    gross: num(e.gross),
    invoiceDate: e.invoice_date,
    docType: e.doc_type ?? "invoice",
    bankPrinted: e.bank_printed === true,
  }));
  const printedBank = new Set(supplierBanks.filter((b) => b.source === "invoice").map((b) => b.supplier_id));

  const facts: TenantFacts = {
    today: now.toISOString().slice(0, 10),
    readyThreshold: settings.data?.auto_ready_confidence ?? 90,
    suppliers: suppliers.map((s) => ({ id: s.id, name: s.name, taxNumber: s.tax_number, active: s.active, defaultTaxType: s.default_tax_type })),
    chart: chart.filter((a) => a.code).map((a) => ({ code: a.code as string, name: a.name, class: a.class, status: a.status, taxType: a.tax_type })),
    taxRates: taxRates.map((t) => ({ taxType: t.tax_type, name: t.name, effectiveRate: num(t.effective_rate), status: t.status, canApplyToExpenses: t.can_apply_to_expenses })),
    rules: rules.map((r): RuleRow => ({ supplierId: r.supplier_id, matchText: r.match_text, nominal: r.nominal, taxType: r.tax_type })),
    historyFor: (id) => historyRows.get(id) ?? [],
    bankOnFileFor: (id) => onFile(id).hashes,
    bankXeroFor: (id) => ({ unreadable: unreadableInXero.has(id), recentChanges: onFile(id).recentChanges }),
    earlier,
    supplierPrintedBank: (id) => printedBank.has(id),
  };

  const s = inv.extraction;
  const stored: StoredInvoice = {
    docType: (["invoice", "credit_note", "statement", "other"].includes(inv.doc_type ?? "") ? inv.doc_type : s.doc_type) as StoredInvoice["docType"],
    supplierName: inv.supplier_name_raw,
    vatNumber: inv.vat_number,
    invoiceNumber: inv.invoice_number,
    invoiceDate: inv.invoice_date,
    currency: inv.currency,
    net: num(inv.net),
    vat: num(inv.vat),
    gross: num(inv.gross),
    bankPrinted: s.bank_printed === true,
    finalProblems: Array.isArray(s.meta?.final_problems) ? s.meta.final_problems : [],
  };
  const lines: StoredLine[] = lineRows.map((l) => ({ description: l.description, net: num(l.net), vatRate: num(l.vat_rate), vat: num(l.vat) }));

  // A coding decided on an earlier attempt is reused (checkpoint), so the AI is never asked twice.
  const existingCoding: Coding | null =
    inv.coding_source && inv.nominal_suggested
      ? { source: inv.coding_source as Coding["source"], nominal: inv.nominal_suggested, taxType: inv.tax_type_suggested, confidence: inv.coding_confidence ?? 0, reason: inv.coding_reason ?? "" }
      : null;
  const aiAlreadyDeclined = inv.coding_source === null && inv.coding_reason === NO_AI_CODE;
  let extraPence = 0;

  const assessment = await assessInvoice(stored, lines, facts, {
    invoiceHash: invHash,
    existingCoding,
    aiNominal: aiAlreadyDeclined
      ? undefined
      : async (allowedCodes) => {
          const names = new Map(facts.chart.map((a) => [a.code, a.name]));
          const input = { allowed: allowedCodes.map((code) => ({ code, name: names.get(code) ?? code })), supplierName: stored.supplierName, descriptions: lines.map((l) => l.description) };
          let outcome;
          try {
            outcome = await suggestNominalWithAi(input, inv.file_sha256, { provider: deps.codingProvider, guard: deps.guardFor(tenantId) });
          } catch (err) {
            if (err instanceof CodingInterrupted) {
              if (err.call) await recordCalls(service, tenantId, inv.id, [err.call], deps.usdGbpRate);
              throw err.reason; // spending limit: wait; transient: retry
            }
            throw err;
          }
          if (outcome.call) extraPence += await recordCalls(service, tenantId, inv.id, [outcome.call], deps.usdGbpRate);
          // Checkpoint the AI's answer before anything else can fail.
          const cp = outcome.nominal
            ? { coding_source: "ai", nominal_suggested: outcome.nominal, coding_confidence: 60, coding_reason: null }
            : { coding_source: null, coding_reason: NO_AI_CODE };
          const { error: cpError } = await service.from("invoices").update({ ...cp, cost_pence: (num(inv.cost_pence) ?? 0) + extraPence }).eq("id", inv.id).eq("tenant_id", tenantId);
          if (cpError) throw new PersistenceError("the coding suggestion", cpError.code);
          return outcome.nominal;
        },
  });

  const { match, coding, checks, decision } = assessment;
  const update = {
    supplier_id: match.supplier?.id ?? null,
    supplier_match: { method: match.method, supplier_id: match.supplier?.id ?? null },
    nominal_suggested: coding?.nominal ?? null,
    tax_type_suggested: coding?.taxType ?? null,
    coding_source: coding?.source ?? null,
    coding_confidence: coding?.confidence ?? null,
    coding_reason: coding?.reason ?? (assessment.askedAi || aiAlreadyDeclined ? NO_AI_CODE : null),
    checks: { results: checks.map((c) => ({ check: c.check, result: c.result, label: c.label, reason: c.reason })), label: decision.label },
    status: decision.status,
    error: decision.reason,
    checked_at: now.toISOString(),
    ...(extraPence > 0 ? { cost_pence: (num(inv.cost_pence) ?? 0) + extraPence } : {}),
  };
  // Lines first (safe to repeat), then the invoice, guarded so a person's change is never overwritten.
  if (coding) {
    const { error: lineError } = await service.from("invoice_lines").update({ nominal: coding.nominal }).eq("invoice_id", inv.id).eq("tenant_id", tenantId);
    if (lineError) throw new PersistenceError("the line coding", lineError.code);
  }
  for (const [rate, taxType] of assessment.taxTypeByRate) {
    const { error: taxError } = await service.from("invoice_lines").update({ tax_type: taxType }).eq("invoice_id", inv.id).eq("tenant_id", tenantId).eq("vat_rate", rate);
    if (taxError) throw new PersistenceError("the line tax types", taxError.code);
  }
  const { data: done, error: updateError } = await service
    .from("invoices")
    .update(update)
    .eq("id", inv.id)
    .eq("tenant_id", tenantId)
    .eq("status", "needs_review")
    .is("checked_at", null)
    .select("id");
  if (updateError) throw new PersistenceError("the checks", updateError.code);
  if (!done || done.length === 0) return; // someone acted on it meanwhile: leave their decision alone

  const count = (r: string) => checks.filter((c) => c.result === r).length;
  await recordSystemEvent(service, {
    tenantId,
    invoiceId: inv.id,
    type: "invoice.checked",
    detail: {
      summary: decision.status === "ready" ? `Checks passed: ${decision.label}.` : `${decision.status === "flagged" ? "Flagged" : "Needs review"}: ${decision.label}.`,
      status: decision.status,
      failed: count("fail"),
      warned: count("warn"),
      supplier_match: match.method,
      coding_source: coding?.source ?? null,
    },
  });
}

type EarlierRow = { id: string; supplier_id: string | null; supplier_name_raw: string | null; invoice_number: string | null; gross: number | string | null; invoice_date: string | null; doc_type: string | null; bank_printed: unknown };
const EARLIER_COLUMNS = "id, supplier_id, supplier_name_raw, invoice_number, gross, invoice_date, doc_type, bank_printed:extraction->bank_printed";

/** Earlier invoices with the same invoice number, or the same total within the duplicate date window (finding 7). */
async function duplicateCandidates(
  service: SupabaseClient,
  tenantId: string,
  inv: { id: string; created_at: string; invoice_number: string | null; gross: number | string | null; invoice_date: string | null },
): Promise<EarlierRow[]> {
  const base = () => service.from("invoices").select(EARLIER_COLUMNS).eq("tenant_id", tenantId).neq("id", inv.id).neq("status", "rejected").lt("created_at", inv.created_at);
  const out: EarlierRow[] = [];
  const number = inv.invoice_number ? normNumber(inv.invoice_number) : "";
  if (number) {
    const { data, error } = await base().eq("invoice_number_norm", number).limit(500);
    if (error) throw new PersistenceError("earlier invoices", error.code, "load");
    out.push(...((data ?? []) as EarlierRow[]));
  }
  const gross = inv.gross === null ? null : Number(inv.gross);
  if (gross !== null && Number.isFinite(gross) && inv.invoice_date) {
    const day = (d: number) => new Date(Date.parse(`${inv.invoice_date}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await base().eq("gross", gross).gte("invoice_date", day(-DUPLICATE_DATE_WINDOW_DAYS)).lte("invoice_date", day(DUPLICATE_DATE_WINDOW_DAYS)).limit(500);
    if (error) throw new PersistenceError("earlier invoices", error.code, "load");
    out.push(...((data ?? []) as EarlierRow[]));
  }
  return out;
}
