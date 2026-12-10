import type { ChartAccount, Coding, TaxRate } from "./types.ts";

/*
  Coding suggestions, decided by code in this order (brief section 6, step 7):
   1. the supplier's own history: its most-used code, if it has been used at least 3 times and on at least
      80% of the supplier's bills (confidence 95; otherwise 75, below the default ready threshold);
   2. a coding rule: one for this supplier (90), or one whose text appears in a line description (85);
   3. the AI, choosing ONLY from the tenant's active expense accounts (lib/ai/coding.ts); capped at 60.
  A code that is not an active expense account in the tenant's chart is never suggested, whatever its source.
  Tax types are chosen by code from the line VAT rates and the tenant's tax rates; the model never sets one.
*/

export const CONFIDENCE = { historyConsistent: 95, historyMixed: 75, supplierRule: 90, textRule: 85, aiCap: 60 } as const;

export type HistoryRow = { nominal: string; taxType: string; uses: number };
export type RuleRow = { supplierId: string | null; matchText: string | null; nominal: string; taxType: string | null };

/** The codes an expense may be posted to: active accounts in the EXPENSE class with a code. */
export function allowedNominals(chart: ChartAccount[]): string[] {
  return chart.filter((a) => a.status === "ACTIVE" && a.class === "EXPENSE" && a.code).map((a) => a.code).sort();
}

/** The expense tax type for a printed VAT rate, preferring the supplier's usual type when it has that rate. */
export function taxTypeForRate(rate: number | null, rates: TaxRate[], preferred: string | null): string | null {
  if (rate === null) return null;
  const usable = rates.filter((t) => t.status === "ACTIVE" && t.canApplyToExpenses !== false && t.effectiveRate !== null && Math.abs((t.effectiveRate as number) - rate) < 0.001);
  if (preferred && usable.some((t) => t.taxType === preferred)) return preferred;
  const standard: Record<number, string> = { 20: "INPUT2", 5: "RRINPUT", 0: "ZERORATEDINPUT" };
  return usable.find((t) => t.taxType === standard[rate])?.taxType ?? usable[0]?.taxType ?? null;
}

/** The header tax type: the one for the rate carrying the most net value. */
export function headerTaxType(lines: { net: number | null; vatRate: number | null }[], rates: TaxRate[], preferred: string | null): string | null {
  const weight = new Map<number, number>();
  for (const l of lines) if (l.vatRate !== null) weight.set(l.vatRate, (weight.get(l.vatRate) ?? 0) + Math.abs(l.net ?? 0));
  const top = [...weight.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? taxTypeForRate(top[0], rates, preferred) : preferred;
}

export function codingFromHistory(history: HistoryRow[], allowed: string[]): Omit<Coding, "taxType"> | null {
  const usable = history.filter((h) => allowed.includes(h.nominal) && h.uses > 0);
  if (usable.length === 0) return null;
  const byCode = new Map<string, number>();
  for (const h of usable) byCode.set(h.nominal, (byCode.get(h.nominal) ?? 0) + h.uses);
  const total = [...byCode.values()].reduce((t, n) => t + n, 0);
  const [nominal, uses] = [...byCode.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const consistent = uses >= 3 && uses / total >= 0.8;
  return {
    source: "history",
    nominal,
    confidence: consistent ? CONFIDENCE.historyConsistent : CONFIDENCE.historyMixed,
    reason: consistent ? `This supplier's bills are usually coded to ${nominal} (${uses} of ${total}).` : `This supplier's bills have been coded to several accounts; ${nominal} is the most common (${uses} of ${total}).`,
  };
}

/** The AI's choice as a coding suggestion: always capped, so it can never reach the ready threshold alone. */
export function codingFromAi(nominal: string, allowed: string[]): Omit<Coding, "taxType"> | null {
  if (!allowed.includes(nominal)) return null;
  return { source: "ai", nominal, confidence: CONFIDENCE.aiCap, reason: `Suggested by the AI from your chart of accounts: ${nominal}. Confirm it.` };
}

/** Adds the tax type, chosen by code from the lines' VAT rates (the supplier's usual type preferred). */
export function withTaxType(c: Omit<Coding, "taxType">, lines: { net: number | null; vatRate: number | null }[], rates: TaxRate[], preferred: string | null): Coding {
  return { ...c, taxType: headerTaxType(lines, rates, preferred) };
}

export function codingFromRules(rules: RuleRow[], supplierId: string | null, descriptions: (string | null)[], allowed: string[]): Omit<Coding, "taxType"> | null {
  const usable = rules.filter((r) => allowed.includes(r.nominal));
  const forSupplier = supplierId ? usable.find((r) => r.supplierId === supplierId && r.matchText === null) : undefined;
  if (forSupplier) return { source: "rule", nominal: forSupplier.nominal, confidence: CONFIDENCE.supplierRule, reason: `A coding rule codes this supplier to ${forSupplier.nominal}.` };
  const text = descriptions.filter((d): d is string => !!d).map((d) => d.toLowerCase());
  const byText = usable.find((r) => r.matchText && (r.supplierId === null || r.supplierId === supplierId) && text.some((d) => d.includes((r.matchText as string).toLowerCase())));
  if (byText) return { source: "rule", nominal: byText.nominal, confidence: CONFIDENCE.textRule, reason: `A coding rule codes lines containing "${byText.matchText}" to ${byText.nominal}.` };
  return null;
}
