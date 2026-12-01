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
  | "totals" // net plus VAT does not equal gross
  | "lines" // line nets do not add up to the header net
  | "line_math" // quantity times unit price does not equal the line net
  | "low_confidence";

export type Problem = { kind: ProblemKind; field?: string };

export const LOW_CONFIDENCE_BELOW = 60;
const TOLERANCE = 0.011; // one penny, allowing for floating point

export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function digits(s: string): string {
  return s.replace(/\D/g, "");
}

export function validateExtraction(e: Extraction, now: Date): Problem[] {
  const problems: Problem[] = [];
  const add = (kind: ProblemKind, field?: string) => problems.push({ kind, field });
  const isMoney = e.doc_type === "invoice" || e.doc_type === "credit_note";

  if (isMoney) {
    for (const f of ["supplier_name", "invoice_number", "invoice_date", "gross"] as const) if (e[f] === null) add("incomplete", f);
  }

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
  }

  if (isMoney) {
    if (e.net !== null && e.vat !== null && e.gross !== null && Math.abs(e.net + e.vat - e.gross) > TOLERANCE) add("totals");
    const lineNets = e.lines.map((l) => l.net);
    if (e.net !== null && lineNets.length > 0 && lineNets.every((n): n is number => n !== null)) {
      const sum = lineNets.reduce((t, n) => t + n, 0);
      if (Math.abs(sum - e.net) > TOLERANCE) add("lines");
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
  if (kinds.has("bad_bank")) parts.push("bank details look misread");
  if (kinds.has("totals") || kinds.has("lines") || kinds.has("line_math")) parts.push("the amounts do not add up");
  if (kinds.has("low_confidence")) parts.push("some fields were hard to read");
  return parts.length ? `Check the figures: ${parts.join("; ")}.` : "";
}
