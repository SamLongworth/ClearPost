import { containsBankText } from "./redact.ts";
import { CONFIDENCE_FIELDS } from "./schema.ts";
import type { Extraction } from "./schema.ts";

/*
  Checks the extraction for internal consistency, in code. A problem means "this reading may be wrong",
  and triggers one retry on the stronger model. It is NOT a business check: whether an invoice is a
  duplicate, from a known supplier, or has the right bank details is decided later by the checks engine.
*/

export type ProblemKind =
  | "schema" // the reply was not valid JSON for the schema
  | "truncated" // the reply was cut off
  | "refusal" // the provider declined to read the document
  | "incomplete" // a field every invoice has is missing
  | "bad_date"
  | "bad_currency"
  | "bad_bank"
  | "bank_in_text" // bank details appear in free text but were not captured as bank details
  | "sign" // a credit note with positive amounts, or an invoice with a negative total
  | "totals" // net plus VAT does not equal gross (or VAT is missing while net and gross differ)
  | "lines" // line amounts add up to neither the net nor the gross total
  | "vat_lines" // the header VAT does not match the VAT implied by the lines and their rates
  | "line_math" // quantity times unit price does not equal the line amount
  | "out_of_range" // a number too large to be a real invoice value
  | "low_confidence";

export type Problem = { kind: ProblemKind; field?: string };

export const LOW_CONFIDENCE_BELOW = 60;
const TOLERANCE = 0.011; // one penny, allowing for floating point

// Plausibility ceilings, well inside what the database columns can hold.
export const MAX_AMOUNT = 1e10; // money on an invoice or a line
export const MAX_QUANTITY = 1e9;
export const MAX_VAT_RATE = 100;

export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function digits(s: string): string {
  return s.replace(/\D/g, "");
}

const near = (a: number, b: number, tol = TOLERANCE) => Math.abs(a - b) <= tol;

/**
 * Whether the line amounts are net of VAT or include it. Some suppliers print VAT-inclusive line
 * amounts; that is a legitimate layout, not a misreading, so it must not trigger a retry.
 */
export type LineBasis = "net" | "vat_inclusive" | "unknown";
export function lineBasis(e: Extraction): LineBasis {
  const nets = e.lines.map((l) => l.net);
  if (nets.length === 0 || !nets.every((n): n is number => n !== null)) return "unknown";
  const sum = nets.reduce((t, n) => t + n, 0);
  if (e.net !== null && near(sum, e.net)) return "net";
  if (e.gross !== null && near(sum, e.gross) && (e.net === null || !near(e.net, e.gross))) return "vat_inclusive";
  return "unknown";
}

export function validateExtraction(e: Extraction, now: Date): Problem[] {
  const problems: Problem[] = [];
  const add = (kind: ProblemKind, field?: string) => problems.push({ kind, field });
  const isMoney = e.doc_type === "invoice" || e.doc_type === "credit_note";

  if (isMoney) {
    for (const f of ["supplier_name", "invoice_number", "invoice_date", "gross"] as const) if (e[f] === null) add("incomplete", f);
    if (e.net === null && e.vat !== null) add("incomplete", "net");
  }

  // Values a database column (or a real invoice) cannot hold.
  for (const f of ["net", "vat", "gross"] as const) {
    const v = e[f];
    if (v !== null && Math.abs(v) >= MAX_AMOUNT) add("out_of_range", f);
  }
  e.lines.forEach((l, i) => {
    if ((l.net !== null && Math.abs(l.net) >= MAX_AMOUNT) || (l.unit_amount !== null && Math.abs(l.unit_amount) >= MAX_AMOUNT)) add("out_of_range", `line ${i + 1}`);
    if (l.quantity !== null && Math.abs(l.quantity) >= MAX_QUANTITY) add("out_of_range", `line ${i + 1}`);
    if (l.vat_rate !== null && (l.vat_rate < 0 || l.vat_rate > MAX_VAT_RATE)) add("out_of_range", `line ${i + 1}`);
  });

  const year = now.getUTCFullYear();
  for (const f of ["invoice_date", "due_date"] as const) {
    const v = e[f];
    if (v === null) continue;
    if (!isRealDate(v) || +v.slice(0, 4) < 2000 || +v.slice(0, 4) > year + 5) add("bad_date", f);
  }

  if (e.currency !== null && !/^[A-Z]{3}$/.test(e.currency)) add("bad_currency", "currency");

  if (e.bank) {
    const sort = e.bank.sort_code ? digits(e.bank.sort_code) : null;
    const acc = e.bank.account_number ? digits(e.bank.account_number) : null;
    const iban = e.bank.iban ? e.bank.iban.replace(/\s/g, "").toUpperCase() : null;
    if (sort !== null && sort.length !== 6) add("bad_bank", "sort_code");
    if (acc !== null && (acc.length < 6 || acc.length > 8)) add("bad_bank", "account_number");
    if (iban !== null && !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) add("bad_bank", "iban");
    // Half a set of UK details is a misreading, and would leave nothing usable to compare.
    if ((sort !== null) !== (acc !== null) && iban === null) add("bad_bank", sort === null ? "sort_code" : "account_number");
  }
  const freeText = [e.payment_terms, e.supplier_address, e.po_number, ...e.lines.map((l) => l.description)];
  if (e.bank === null && freeText.some(containsBankText)) add("bank_in_text");

  if (isMoney) {
    // Credit notes are reported negative; an invoice's total is not negative.
    if (e.doc_type === "credit_note" && ((e.gross !== null && e.gross > 0) || (e.net !== null && e.net > 0))) add("sign");
    if (e.doc_type === "invoice" && e.gross !== null && e.gross < 0) add("sign");

    if (e.net !== null && e.gross !== null) {
      if (e.vat !== null) {
        if (!near(e.net + e.vat, e.gross)) add("totals");
      } else if (!near(e.net, e.gross)) {
        add("totals", "vat"); // VAT not read, but net and gross differ
      }
    }

    const basis = lineBasis(e);
    const linesComplete = e.lines.length > 0 && e.lines.every((l) => l.net !== null);
    if (linesComplete && basis === "unknown" && (e.net !== null || e.gross !== null)) add("lines");

    // VAT implied by the lines and their rates, allowing half a penny of rounding per line.
    if (e.vat !== null && basis !== "unknown" && e.lines.every((l) => l.net !== null && l.vat_rate !== null)) {
      const implied = e.lines.reduce((t, l) => {
        const amount = l.net as number;
        const rate = (l.vat_rate as number) / 100;
        return t + (basis === "net" ? amount * rate : amount - amount / (1 + rate));
      }, 0);
      if (!near(implied, e.vat, TOLERANCE + 0.005 * e.lines.length)) add("vat_lines");
    }

    for (const [i, l] of e.lines.entries()) {
      if (l.quantity !== null && l.unit_amount !== null && l.net !== null) {
        const expected = l.quantity * l.unit_amount;
        const gap = Math.abs(Math.abs(expected) - Math.abs(l.net));
        if (gap > Math.max(0.02, 0.005 * Math.abs(l.net))) add("line_math", `line ${i + 1}`);
      }
    }
  }

  for (const f of CONFIDENCE_FIELDS) {
    if (!isMoney && f !== "supplier_name") continue;
    if (e.confidence[f] < LOW_CONFIDENCE_BELOW) add("low_confidence", f);
  }
  return problems;
}

/** Plain-English reasons, for the queue's "why" column and the audit trail. */
export function describeProblems(problems: Problem[]): string {
  const kinds = new Set(problems.map((p) => p.kind));
  const parts: string[] = [];
  if (kinds.has("refusal")) parts.push("the AI declined to read the document");
  if (kinds.has("schema") || kinds.has("truncated")) parts.push("the reading could not be completed");
  if (kinds.has("incomplete")) parts.push("a required field is missing");
  if (kinds.has("bad_date")) parts.push("a date could not be read");
  if (kinds.has("bad_currency")) parts.push("the currency could not be read");
  if (kinds.has("bad_bank")) parts.push("bank details look misread or incomplete");
  if (kinds.has("bank_in_text")) parts.push("bank details are printed but were not captured");
  if (kinds.has("sign")) parts.push("the amounts have the wrong sign for this document type");
  if (kinds.has("totals") || kinds.has("lines") || kinds.has("vat_lines") || kinds.has("line_math")) parts.push("the amounts do not add up");
  if (kinds.has("out_of_range")) parts.push("a figure is too large to be right");
  if (kinds.has("low_confidence")) parts.push("some fields were hard to read");
  return parts.length ? `Check the figures: ${parts.join("; ")}.` : "";
}
