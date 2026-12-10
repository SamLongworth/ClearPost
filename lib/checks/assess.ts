import { allowedNominals, codingFromAi, codingFromHistory, codingFromRules, taxTypeForRate, withTaxType } from "./coding.ts";
import type { HistoryRow, RuleRow } from "./coding.ts";
import { decideStatus, findDuplicate, runChecks, sameSupplier } from "./engine.ts";
import type { DuplicateHit, LedgerInvoice } from "./engine.ts";
import { matchSupplier, normaliseName } from "./supplierMatch.ts";
import type { ChartAccount, CheckResult, Coding, Decision, SupplierMatch, SupplierRecord, TaxRate } from "./types.ts";

/*
  One invoice through supplier matching, coding and the checks engine. Used by the invoice.check job
  (modules/ap/pipeline/check.ts) and by the eval runner, so the eval scores exactly the code the app runs.
  Inputs are facts already stored by code; the only model involvement is the optional `aiNominal`
  callback, whose answer is accepted only if it is on the allowed list and is always capped and reviewed.
*/

export type StoredInvoice = {
  docType: "invoice" | "credit_note" | "statement" | "other";
  supplierName: string | null;
  vatNumber: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  currency: string | null;
  net: number | null;
  vat: number | null;
  gross: number | null;
  /** extraction.bank_printed */
  bankPrinted: boolean;
  /** extraction.meta.final_problems */
  finalProblems: string[];
};

export type StoredLine = { description: string | null; net: number | null; vatRate: number | null; vat: number | null };

export type TenantFacts = {
  today: string;
  readyThreshold: number;
  suppliers: SupplierRecord[];
  chart: ChartAccount[];
  taxRates: TaxRate[];
  rules: RuleRow[];
  historyFor: (supplierId: string) => HistoryRow[];
  /** Keyed hashes of a supplier's accounts on file (comparable with the invoice's hash), ranked (bankRanking.ts). */
  bankOnFileFor: (supplierId: string) => string[];
  /** Xero's side of the supplier's bank details: unreadable in Xero, and recent unacknowledged changes. */
  bankXeroFor?: (supplierId: string) => { unreadable: boolean; recentChanges: { hash: string; changedOn: string; warnUntil: string }[] };
  /** Earlier invoices of this tenant (not this one, not rejected). */
  earlier: LedgerInvoice[];
  /** The supplier has an account on file that came from one of its invoices (it printed bank details before). */
  supplierPrintedBank?: (supplierId: string) => boolean;
};

export type Assessment = {
  match: SupplierMatch;
  supplierKey: string;
  duplicate: DuplicateHit | null;
  coding: Coding | null;
  /** Tax type per line VAT rate, chosen by code. */
  taxTypeByRate: Map<number, string | null>;
  checks: CheckResult[];
  decision: Decision;
  /** True when the AI was asked for a code (so the caller can record the call). */
  askedAi: boolean;
};

export function supplierKeyFor(match: SupplierMatch, printedName: string | null): string {
  return match.supplier ? `sup:${match.supplier.id}` : `raw:${normaliseName(printedName ?? "")}`;
}

/** A matched invoice is also known by its printed name (finding 7). */
export function altKeysFor(match: SupplierMatch, printedName: string | null): string[] {
  const raw = normaliseName(printedName ?? "");
  return match.supplier && raw ? [`raw:${raw}`] : [];
}

export async function assessInvoice(
  inv: StoredInvoice,
  lines: StoredLine[],
  t: TenantFacts,
  options: {
    invoiceHash: string | null;
    /** A coding decided on an earlier attempt (checkpoint): reused, so a retry never asks the AI again. */
    existingCoding?: Coding | null;
    aiNominal?: (allowed: string[]) => Promise<string | null>;
  },
): Promise<Assessment> {
  const match = matchSupplier({ name: inv.supplierName, vatNumber: inv.vatNumber }, t.suppliers);
  const supplierKey = supplierKeyFor(match, inv.supplierName);
  const altKeys = altKeysFor(match, inv.supplierName);
  const duplicate = findDuplicate({ supplierKey, altKeys, invoiceNumber: inv.invoiceNumber, gross: inv.gross, invoiceDate: inv.invoiceDate, docType: inv.docType }, t.earlier);

  const allowed = allowedNominals(t.chart);
  const preferredTax = match.supplier?.defaultTaxType ?? null;
  const lineAmounts = lines.map((l) => ({ net: l.net, vatRate: l.vatRate }));
  const isBill = inv.docType === "invoice" || inv.docType === "credit_note";

  let coding: Coding | null = options.existingCoding ?? null;
  let askedAi = false;
  if (!coding && isBill) {
    const supplierId = match.supplier?.id ?? null;
    const base =
      (supplierId ? codingFromHistory(t.historyFor(supplierId), allowed) : null) ??
      codingFromRules(t.rules, supplierId, lines.map((l) => l.description), allowed);
    if (base) coding = withTaxType(base, lineAmounts, t.taxRates, historyTax(t, supplierId, base.nominal) ?? preferredTax);
    else if (options.aiNominal && !duplicate) {
      // The AI only when code found nothing, and never for a likely duplicate (it would be flagged anyway).
      askedAi = true;
      const chosen = await options.aiNominal(allowed);
      const ai = chosen ? codingFromAi(chosen, allowed) : null;
      if (ai) coding = withTaxType(ai, lineAmounts, t.taxRates, preferredTax);
    }
  }

  const taxTypeByRate = new Map<number, string | null>();
  for (const l of lines) if (l.vatRate !== null && !taxTypeByRate.has(l.vatRate)) taxTypeByRate.set(l.vatRate, taxTypeForRate(l.vatRate, t.taxRates, historyTax(t, match.supplier?.id ?? null, coding?.nominal ?? null) ?? preferredTax));

  const checks = runChecks({
    today: t.today,
    docType: inv.docType,
    currency: inv.currency,
    invoiceDate: inv.invoiceDate,
    net: inv.net,
    vat: inv.vat,
    gross: inv.gross,
    lines: lines.map((l) => ({ net: l.net, vatRate: l.vatRate, vat: l.vat })),
    finalProblems: inv.finalProblems,
    match: { method: match.method, supplierName: match.supplier?.name ?? null, defaultTaxType: match.supplier?.defaultTaxType ?? null },
    duplicate,
    bank: {
      printed: inv.bankPrinted,
      invoiceHash: options.invoiceHash,
      readProblem: inv.finalProblems.includes("bad_bank") || inv.finalProblems.includes("bank_in_text"),
      onFile: match.supplier ? t.bankOnFileFor(match.supplier.id) : null,
      xeroUnreadable: match.supplier ? (t.bankXeroFor?.(match.supplier.id).unreadable ?? false) : false,
      recentXeroChanges: match.supplier ? (t.bankXeroFor?.(match.supplier.id).recentChanges ?? []) : [],
      printedBefore: t.earlier.some((e) => sameSupplier(e, { supplierKey, altKeys }) && e.bankPrinted === true) || (match.supplier ? (t.supplierPrintedBank?.(match.supplier.id) ?? false) : false),
    },
  });
  const decision = decideStatus(checks, inv.docType, coding, t.readyThreshold);
  return { match, supplierKey, duplicate, coding, taxTypeByRate, checks, decision, askedAi };
}

/** The tax type this supplier's history uses with this code, if any. */
function historyTax(t: TenantFacts, supplierId: string | null, nominal: string | null): string | null {
  if (!supplierId || !nominal) return null;
  const rows = t.historyFor(supplierId).filter((h) => h.nominal === nominal && h.taxType);
  return rows.sort((a, b) => b.uses - a.uses)[0]?.taxType ?? null;
}
