import { CHECK_ORDER } from "./types.ts";
import type { CheckOutcome, CheckResult, Coding, Decision, MatchMethod } from "./types.ts";

/*
  The checks engine. Pure functions over facts that code has already established: stored figures,
  the supplier match, keyed bank hashes, earlier invoices and today's date. Each check returns pass,
  warn or fail with a plain-English reason. The status follows from the checks and the coding, never
  from anything the model says about itself: its confidence and its document type can only ever make
  an invoice LESS likely to be ready (requirement M3, docs/day4-requirements.md).

  Rules (also in evals/README.md, which the eval oracle encodes):
  - Duplicate: fail on the same supplier and invoice number, or the same supplier, gross and an
    invoice date within 3 days, as an earlier invoice. (Same file: caught at intake.)
  - Supplier: pass on an exact, normalised or VAT-number match to an active contact; warn on a fuzzy
    match, an archived contact or no match.
  - Totals: net + VAT = gross within 1p; line nets sum to net within 1p; line VAT sums to VAT within
    1p, or half a penny per line for per-line rounding on long invoices.
  - Bank (requirement H4): fail if the supplier has accounts on file and none matches; warn if the
    supplier is new or has nothing on file, or if details are printed but could not be read and stored
    reliably. No bank details printed is not applicable (na), unless the supplier printed them on an
    earlier invoice: then it is a warning. Absence is never a pass.
  - Sanity: fail if dated more than 31 days ahead or with amounts of the wrong sign; warn if dated
    ahead, older than 12 months, with a VAT rate other than 0, 5 or 20%, not in GBP or with no
    currency, a credit note, no VAT from a normally VAT-able supplier, or if the reading left problems.
  - Status: any fail is flagged; otherwise any warn, a statement or other document, or coding that is
    missing, AI-only or below the tenant's threshold is needs review; otherwise ready.
*/

export const FUTURE_FAIL_DAYS = 31;
export const OLD_WARN_DAYS = 365;
export const DUPLICATE_DATE_WINDOW_DAYS = 3;
export const UK_VAT_RATES = [0, 5, 20];
const PENNY = 0.011;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const money = (n: number) => `£${Math.abs(n).toFixed(2)}`;

// ------------------------------------------------------------------ duplicates

/**
 * supplierKey: the matched supplier (sup:<id>) or, unmatched, the printed name (raw:<name>). altKeys: the other
 * names the same invoice is known by (the printed name of a matched invoice), so an earlier copy read before its
 * supplier was matched still meets a later matched copy (review Tier 1, finding 7).
 */
export type LedgerInvoice = { id: string; supplierKey: string; altKeys?: string[]; invoiceNumber: string | null; gross: number | null; invoiceDate: string | null; docType: string; bankPrinted?: boolean };

/** Same supplier: any of the two invoices' keys in common. */
export function sameSupplier(a: Pick<LedgerInvoice, "supplierKey" | "altKeys">, b: Pick<LedgerInvoice, "supplierKey" | "altKeys">): boolean {
  const ka = [a.supplierKey, ...(a.altKeys ?? [])].filter((k) => k !== "raw:");
  const kb = new Set([b.supplierKey, ...(b.altKeys ?? [])].filter((k) => k !== "raw:"));
  return ka.some((k) => kb.has(k)) || (a.supplierKey === b.supplierKey);
}
export type DuplicateHit = { id: string; how: "number" | "amount_and_date" };

/** The invoice number as compared (the database keeps the same form in invoices.invoice_number_norm, migration 0049). */
export const normNumber = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The earlier invoice this one duplicates, if any. `earlier` must not include this invoice. */
export function findDuplicate(inv: Omit<LedgerInvoice, "id" | "bankPrinted">, earlier: LedgerInvoice[]): DuplicateHit | null {
  const same = earlier.filter((e) => sameSupplier(e, inv) && e.docType === inv.docType);
  if (inv.invoiceNumber) {
    const n = normNumber(inv.invoiceNumber);
    const hit = same.find((e) => e.invoiceNumber !== null && normNumber(e.invoiceNumber) === n);
    if (n && hit) return { id: hit.id, how: "number" };
  }
  if (inv.gross !== null && inv.invoiceDate) {
    const hit = same.find(
      (e) => e.gross !== null && e.invoiceDate !== null && Math.abs(e.gross - (inv.gross as number)) < 0.005 && Math.abs(daysBetween(e.invoiceDate, inv.invoiceDate as string)) <= DUPLICATE_DATE_WINDOW_DAYS,
    );
    if (hit) return { id: hit.id, how: "amount_and_date" };
  }
  return null;
}

// ------------------------------------------------------------------ the five checks

export type BankFacts = {
  /** The document printed bank details (from the extraction). */
  printed: boolean;
  /** Keyed hash of the stored bank details, or null if nothing usable was stored. */
  invoiceHash: string | null;
  /** The reading reported bank problems (bad_bank or bank_in_text). */
  readProblem: boolean;
  /** Keyed hashes of the matched supplier's accounts on file (not superseded); null when no supplier is matched. */
  onFile: string[] | null;
  /** This supplier printed bank details on an earlier invoice. */
  printedBefore: boolean;
  /** Xero holds bank details for this supplier that Clearpost cannot read (never a match). */
  xeroUnreadable?: boolean;
  /** Accounts on file that changed in Xero recently and are not yet acknowledged (lib/checks/bankRanking.ts). */
  recentXeroChanges?: { hash: string; changedOn: string; warnUntil: string }[];
};

export type CheckFacts = {
  today: string;
  docType: "invoice" | "credit_note" | "statement" | "other";
  currency: string | null;
  invoiceDate: string | null;
  net: number | null;
  vat: number | null;
  gross: number | null;
  /** Stored lines: net-based amounts, VAT computed by code from the printed rate. */
  lines: { net: number | null; vatRate: number | null; vat: number | null }[];
  /** Problems validation still found after the retry (extraction.meta.final_problems). */
  finalProblems: string[];
  match: { method: MatchMethod; supplierName: string | null; defaultTaxType: string | null };
  duplicate: DuplicateHit | null;
  bank: BankFacts;
};

const r = (check: CheckResult["check"], result: CheckOutcome, label: string, reason: string): CheckResult => ({ check, result, label, reason });

function duplicateCheck(f: CheckFacts): CheckResult {
  if (!f.duplicate) return r("duplicate", "pass", "Not a duplicate", "No earlier invoice from this supplier has the same number, or the same amount and date.");
  return f.duplicate.how === "number"
    ? r("duplicate", "fail", "Possible duplicate", "An earlier invoice from this supplier has the same invoice number.")
    : r("duplicate", "fail", "Possible duplicate", `An earlier invoice from this supplier has the same total and a date within ${DUPLICATE_DATE_WINDOW_DAYS} days.`);
}

function supplierCheck(f: CheckFacts): CheckResult {
  const name = f.match.supplierName ?? "";
  switch (f.match.method) {
    case "exact":
    case "normalised":
      return r("supplier", "pass", "Supplier matched", `Matched to ${name} in Xero.`);
    case "vat_number":
      return r("supplier", "pass", "Supplier matched", `Matched to ${name} in Xero by VAT number.`);
    case "fuzzy":
      return r("supplier", "warn", "Check supplier", `The name is close to ${name} in Xero but not the same. Confirm the supplier.`);
    case "archived":
      return r("supplier", "warn", "Archived supplier", `Matched to ${name}, which is archived in Xero.`);
    default:
      return r("supplier", "warn", "New supplier", "No matching contact in Xero. Confirm or create the supplier.");
  }
}

function totalsCheck(f: CheckFacts): CheckResult {
  if (f.gross === null || f.net === null) return r("totals", "fail", "Totals missing", "The net or total amount could not be read.");
  const vat = f.vat ?? 0;
  if (f.vat === null && Math.abs(f.net - f.gross) > PENNY) return r("totals", "fail", "Totals differ", "The VAT amount could not be read and the net does not equal the total.");
  if (Math.abs(f.net + vat - f.gross) > PENNY) return r("totals", "fail", "Totals differ", `Net plus VAT is ${money(f.net + vat)}, but the total is ${money(f.gross)}.`);
  if (f.lines.length > 0) {
    if (f.lines.some((l) => l.net === null)) return r("totals", "warn", "Check lines", "Some line amounts could not be read, so the lines were not reconciled.");
    const lineNet = f.lines.reduce((t, l) => t + (l.net as number), 0);
    // VAT-inclusive lines are converted to net one by one, each rounded to the penny, so their sum can be a few
    // pence off the printed net: the same half a penny per line as the VAT check allows. Lines whose rate was not
    // printed keep their VAT-inclusive amount, so they are reconciled against the total instead (review Tier 2, T2.10).
    const tolerance = Math.max(PENNY, 0.005 * f.lines.length);
    const lineGross = f.lines.reduce((t, l) => t + (l.net as number) + (l.vat ?? 0), 0);
    if (Math.abs(lineNet - f.net) > tolerance && Math.abs(lineGross - f.gross) > tolerance) {
      return r("totals", "fail", "Lines differ", `The lines add up to ${money(lineNet)}, but the net total is ${money(f.net)}.`);
    }
    if (f.lines.every((l) => l.vat !== null)) {
      const lineVat = f.lines.reduce((t, l) => t + (l.vat as number), 0);
      if (Math.abs(lineVat - vat) > Math.max(PENNY, 0.005 * f.lines.length)) return r("totals", "fail", "VAT differs", `The VAT on the lines is ${money(lineVat)}, but the VAT total is ${money(vat)}.`);
    }
  }
  return r("totals", "pass", "Totals reconcile", "Net plus VAT equals the total, and the lines match.");
}

function bankCheck(f: CheckFacts): CheckResult {
  const b = f.bank;
  if (b.readProblem || (b.printed && b.invoiceHash === null)) {
    return r("bank", "warn", "Check bank details", "Bank details are printed but could not be read reliably. Check them against the document before paying.");
  }
  if (!b.printed) {
    return b.printedBefore
      ? r("bank", "warn", "Bank details missing", "This supplier's earlier invoices printed bank details, but this one does not. Confirm how to pay before paying.")
      : r("bank", "na", "No bank details", "No bank details are printed, and this supplier has not printed any before. Nothing to compare.");
  }
  if (b.onFile === null) return r("bank", "warn", "New bank details", "New supplier with bank details. Confirm them independently before paying.");
  if (b.onFile.length === 0) {
    return b.xeroUnreadable
      ? r("bank", "warn", "Xero bank details unreadable", "Xero holds bank details that Clearpost can't read, so there is nothing to compare these with. Confirm them independently before paying.")
      : r("bank", "warn", "New bank details", "There are no bank details on file for this supplier to compare with. Confirm them independently.");
  }
  if (b.invoiceHash !== null && b.onFile.includes(b.invoiceHash)) {
    const changed = (b.recentXeroChanges ?? []).find((c) => c.hash === b.invoiceHash);
    if (changed) {
      return r("bank", "warn", "Bank details changed in Xero", `These bank details match the supplier's record in Xero, but they changed there on ${changed.changedOn}. Confirm the change with the supplier, using a number you already hold, before paying. An admin can acknowledge the change; otherwise this warning stops after ${changed.warnUntil}.`);
    }
    return r("bank", "pass", "Bank details match", "The bank details match the account on file for this supplier.");
  }
  return r("bank", "fail", "Bank details differ", "The bank details differ from the account on file for this supplier. Confirm with the supplier by phone, using a number you already hold, before paying.");
}

const PROBLEM_REASONS: Record<string, string> = {
  incomplete: "A required field is missing from the reading.",
  bad_date: "A date could not be read.",
  bad_currency: "The currency could not be read.",
  out_of_range: "A figure on the document is too large to be right.",
  low_confidence: "Some fields were hard to read.",
  schema: "The reading could not be completed.",
  truncated: "The reading could not be completed.",
};

function sanityCheck(f: CheckFacts): CheckResult {
  const fails: string[] = [];
  const warns: string[] = [];
  if (f.finalProblems.includes("sign")) fails.push(f.docType === "credit_note" ? "The amounts have the wrong sign for a credit note." : "The invoice total is negative.");
  if (f.invoiceDate) {
    const age = daysBetween(f.invoiceDate, f.today);
    if (age < -FUTURE_FAIL_DAYS) fails.push("The invoice is dated more than a month ahead. Check the year.");
    else if (age < 0) warns.push("The invoice is dated in the future.");
    if (age > OLD_WARN_DAYS) warns.push("The invoice is more than 12 months old.");
  } else warns.push("The invoice date could not be read.");
  const odd = [...new Set(f.lines.map((l) => l.vatRate).filter((v): v is number => v !== null && !UK_VAT_RATES.includes(v)))];
  if (odd.length) warns.push(`VAT at ${odd.join("%, ")}% is not a current UK rate.`);
  if (f.currency === null) warns.push("No currency is shown.");
  else if (f.currency !== "GBP") warns.push(`The invoice is in ${f.currency}, not pounds.`);
  if (f.docType === "credit_note") warns.push("Credit note: confirm which invoice it relates to.");
  if (f.docType === "invoice" && f.vat === 0 && f.currency === "GBP" && f.match.defaultTaxType === "INPUT2") warns.push("No VAT is charged, but this supplier normally charges VAT.");
  for (const p of new Set(f.finalProblems)) if (PROBLEM_REASONS[p] && !warns.includes(PROBLEM_REASONS[p])) warns.push(PROBLEM_REASONS[p]);
  if (fails.length) return r("sanity", "fail", fails[0].includes("dated") ? "Date in future" : "Wrong sign", [...fails, ...warns].join(" "));
  if (warns.length) return r("sanity", "warn", warns[0].includes("currency") || warns[0].includes("pounds") ? "Not in GBP" : warns[0].includes("Credit note") ? "Credit note" : "Check details", warns.join(" "));
  return r("sanity", "pass", "Details plausible", "The date, VAT rates and currency are plausible.");
}

export function runChecks(f: CheckFacts): CheckResult[] {
  const all = { duplicate: duplicateCheck(f), supplier: supplierCheck(f), totals: totalsCheck(f), bank: bankCheck(f), sanity: sanityCheck(f) };
  return CHECK_ORDER.map((c) => all[c]);
}

// ------------------------------------------------------------------ status

/**
 * The status, decided only from the checks, the document type, the coding and the tenant's threshold.
 * The model's confidence is NOT an input: it can raise a sanity warning (low_confidence) but never a status.
 */
export function decideStatus(checks: CheckResult[], docType: CheckFacts["docType"], coding: Coding | null, readyThreshold: number): Decision {
  const failed = checks.filter((c) => c.result === "fail");
  const warned = checks.filter((c) => c.result === "warn");
  if (failed.length) return { status: "flagged", label: failed.length === 1 ? failed[0].label : `${failed.length} checks failed`, reason: failed.map((c) => c.reason).join(" ") };
  if (docType === "statement" || docType === "other") return { status: "needs_review", label: "Not an invoice", reason: "This looks like a statement or other document, not an invoice." };
  const applicable = checks.filter((c) => c.result !== "na").length;
  if (warned.length) return { status: "needs_review", label: warned.length === 1 ? warned[0].label : `${applicable - warned.length} of ${applicable} passed`, reason: warned.map((c) => c.reason).join(" ") };
  if (!coding) return { status: "needs_review", label: "Coding needed", reason: "No nominal code could be suggested. Choose one." };
  if (coding.source === "ai") return { status: "needs_review", label: "Check coding", reason: "The nominal code was suggested by the AI from your chart of accounts. Confirm it." };
  if (coding.confidence < readyThreshold) return { status: "needs_review", label: "Check coding", reason: "The coding suggestion is below your confidence threshold. Confirm it." };
  return { status: "ready", label: `${applicable} of ${applicable} passed`, reason: null };
}
