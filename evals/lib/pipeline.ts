// The checks stage for the eval: runs each case through the SAME code the app runs (lib/checks/assess.ts)
// against the fictional tenant in evals/world.json, so status accuracy measures the real decisions.
import { CodingInterrupted, suggestNominalWithAi } from "../../lib/ai/coding.ts";
import type { CodingProvider } from "../../lib/ai/coding.ts";
import type { CallRecord } from "../../lib/ai/extract.ts";
import { lineRow, within } from "../../lib/ai/lines.ts";
import type { Extraction } from "../../lib/ai/schema.ts";
import type { SpendGuard } from "../../lib/ai/spend.ts";
import { MAX_AMOUNT, isRealDate, lineBasis } from "../../lib/ai/validate.ts";
import { assessInvoice } from "../../lib/checks/assess.ts";
import type { StoredInvoice, TenantFacts } from "../../lib/checks/assess.ts";
import type { LedgerInvoice } from "../../lib/checks/engine.ts";
import type { CheckName, CheckOutcome, CodingSource, MatchMethod } from "../../lib/checks/types.ts";
import { hashBank, normaliseBank } from "../../lib/crypto/bank.ts";
import type { Case, World } from "../generator/types.ts";

export type Route = "queue" | "other_documents" | "ignored_at_intake";
export type StatusResult = {
  route: Route;
  status: "ready" | "needs_review" | "flagged" | null;
  checks: Record<CheckName, CheckOutcome> | null;
  nominal: string | null;
  codingSource: CodingSource | null;
  supplierMatch: MatchMethod | null;
  label: string | null;
  codingCall: CallRecord | null;
};

const EVAL_HASH_KEY = Buffer.alloc(32, 7); // synthetic data only

export function createEvalPipeline(world: World, opts: { coding: CodingProvider; guard: SpendGuard }) {
  const ledger: LedgerInvoice[] = [];
  const bankHash = (sort: string | null, acc: string | null, iban: string | null) => {
    const n = normaliseBank({ sort_code: sort, account_number: acc, iban });
    return n ? hashBank(n.key, EVAL_HASH_KEY) : null;
  };
  const onFile = new Map<string, string[]>();
  for (const s of world.suppliers) if (s.bank) onFile.set(s.id, [bankHash(s.bank.sort_code, s.bank.account_number, null) as string]);

  const facts = (): TenantFacts => ({
    today: world.today,
    readyThreshold: 90,
    suppliers: world.suppliers.map((s) => ({ id: s.id, name: s.name, taxNumber: s.tax_number, active: s.active, defaultTaxType: s.default_tax_type })),
    chart: world.chart.map((a) => ({ code: a.code, name: a.name, class: a.class, status: a.status, taxType: a.tax_type })),
    taxRates: world.tax_rates.map((t) => ({ taxType: t.tax_type, name: t.name, effectiveRate: t.effective_rate, status: t.status, canApplyToExpenses: t.can_apply_to_expenses })),
    rules: world.coding_rules.map((r) => ({ supplierId: r.supplier_id, matchText: r.match_text, nominal: r.nominal, taxType: r.tax_type })),
    historyFor: (id) => world.coding_history.filter((h) => h.supplier_id === id).map((h) => ({ nominal: h.nominal, taxType: h.tax_type, uses: h.uses })),
    bankOnFileFor: (id) => onFile.get(id) ?? [],
    earlier: [...ledger],
  });

  return {
    /** A file intake turns away: ignored (a logo) or queued for review with a reason. */
    intake(c: Case, reason: string, duplicateOf: string | null): StatusResult {
      const base = { checks: null, nominal: null, codingSource: null, supplierMatch: null, codingCall: null };
      if (duplicateOf) return { ...base, route: "queue", status: "flagged", label: "Same file as an earlier invoice" };
      if (reason === "tiny_image") return { ...base, route: "ignored_at_intake", status: null, label: null };
      return { ...base, route: "queue", status: "needs_review", label: "Could not be read" };
    },

    async assess(c: Case, e: Extraction | null, finalProblems: string[], docKey: string): Promise<StatusResult> {
      const none = { checks: null, nominal: null, codingSource: null, supplierMatch: null, codingCall: null };
      if (!e) return { ...none, route: "queue", status: "needs_review", label: "Could not be read" };
      const route: Route = e.doc_type === "statement" || e.doc_type === "other" ? "other_documents" : "queue";
      // Exactly what the extract stage stores (modules/ap/pipeline/extract.ts apply()).
      const basis = lineBasis(e);
      const lines = e.lines.map((l) => {
        const row = lineRow(l, basis);
        return { description: row.description, net: row.net, vatRate: row.vat_rate, vat: row.vat };
      });
      const stored: StoredInvoice = {
        docType: e.doc_type,
        supplierName: e.supplier_name,
        vatNumber: e.vat_number,
        invoiceNumber: e.invoice_number,
        invoiceDate: e.invoice_date && isRealDate(e.invoice_date) ? e.invoice_date : null,
        currency: e.currency && /^[A-Z]{3}$/.test(e.currency) ? e.currency : null,
        net: within(e.net, MAX_AMOUNT),
        vat: within(e.vat, MAX_AMOUNT),
        gross: within(e.gross, MAX_AMOUNT),
        bankPrinted: e.bank !== null,
        finalProblems,
      };
      let codingCall: CallRecord | null = null;
      const a = await assessInvoice(stored, lines, facts(), {
        invoiceHash: e.bank ? bankHash(e.bank.sort_code, e.bank.account_number, e.bank.iban) : null,
        aiNominal: async (allowedCodes) => {
          const names = new Map(world.chart.map((x) => [x.code, x.name]));
          const input = { allowed: allowedCodes.map((code) => ({ code, name: names.get(code) ?? code })), supplierName: stored.supplierName, descriptions: lines.map((l) => l.description) };
          try {
            const out = await suggestNominalWithAi(input, docKey, { provider: opts.coding, guard: opts.guard });
            codingCall = out.call;
            return out.nominal;
          } catch (err) {
            if (err instanceof CodingInterrupted) codingCall = err.call;
            throw err;
          }
        },
      });
      ledger.push({ id: c.id, supplierKey: a.supplierKey, invoiceNumber: stored.invoiceNumber, gross: stored.gross, invoiceDate: stored.invoiceDate, docType: stored.docType, bankPrinted: stored.bankPrinted });
      return {
        route,
        status: a.decision.status,
        checks: Object.fromEntries(a.checks.map((k) => [k.check, k.result])) as Record<CheckName, CheckOutcome>,
        nominal: a.coding?.nominal ?? null,
        codingSource: a.coding?.source ?? null,
        supplierMatch: a.match.method,
        label: a.decision.label,
        codingCall,
      };
    },
  };
}
