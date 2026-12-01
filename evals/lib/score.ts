// Scores an extraction against the ground truth, field by field. Pure functions, unit tested.
import type { Extraction } from "../../lib/ai/schema.ts";
import type { Case } from "../generator/types.ts";

export type FieldResult = { field: string; correct: boolean };

const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const digits = (s: string) => s.replace(/\D/g, "");

const textEq = (a: string | null, b: string | null) => (a === null || b === null ? a === b : alnum(a) === alnum(b));
const idEq = (a: string | null, b: string | null) => (a === null || b === null ? a === b : compact(a) === compact(b));
const moneyEq = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= 0.005);

function jaccard(a: string, b: string): number {
  const x = new Set(alnum(a).split(" ").filter(Boolean));
  const y = new Set(alnum(b).split(" ").filter(Boolean));
  if (x.size === 0 && y.size === 0) return 1;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

const looseEq = (a: string | null, b: string | null, min = 0.8) => (a === null || b === null ? a === b : jaccard(a, b) >= min);

function bankEq(a: { sort: string | null; acc: string | null } | null, b: { sort: string | null; acc: string | null } | null) {
  if (a === null || b === null) return a === b;
  const acc = (s: string | null) => (s ? digits(s).padStart(8, "0") : null);
  return (a.sort ? digits(a.sort) : null) === (b.sort ? digits(b.sort) : null) && acc(a.acc) === acc(b.acc);
}

export const FIELDS = [
  "doc_type", "supplier_name", "supplier_address", "invoice_number", "invoice_date", "due_date", "currency", "po_number",
  "payment_terms", "vat_number", "company_number", "net", "vat", "gross", "bank_sort_code", "bank_account",
  "line_count", "line_description", "line_quantity", "line_unit_amount", "line_net", "line_vat_rate",
] as const;

export function scoreExtraction(e: Extraction | null, c: Case): FieldResult[] {
  const out: FieldResult[] = [];
  const add = (field: string, correct: boolean) => out.push({ field, correct });

  // Statements and other documents: only the classification is scored.
  if (!c.truth) {
    add("doc_type", e !== null && e.doc_type === c.doc_type);
    return out;
  }
  const t = c.truth;
  if (!e) {
    // Nothing was read: every field is wrong.
    for (const f of ["doc_type", "supplier_name", "supplier_address", "invoice_number", "invoice_date", "due_date", "currency", "po_number", "payment_terms", "vat_number", "company_number", "net", "vat", "gross", "bank_sort_code", "bank_account", "line_count"]) add(f, false);
    for (let i = 0; i < t.lines.length; i++) for (const f of ["line_description", "line_quantity", "line_unit_amount", "line_net", "line_vat_rate"]) add(f, false);
    return out;
  }

  add("doc_type", e.doc_type === t.doc_type);
  add("supplier_name", textEq(e.supplier_name, t.supplier_name));
  add("supplier_address", looseEq(e.supplier_address, t.supplier_address));
  add("invoice_number", idEq(e.invoice_number, t.invoice_number));
  add("invoice_date", e.invoice_date === t.invoice_date);
  add("due_date", e.due_date === t.due_date);
  add("currency", e.currency === t.currency);
  add("po_number", idEq(e.po_number, t.po_number));
  add("payment_terms", textEq(e.payment_terms, t.payment_terms));
  add("vat_number", idEq(e.vat_number, t.vat_number));
  add("company_number", idEq(e.company_number, t.company_number));
  add("net", moneyEq(e.net, t.net));
  add("vat", moneyEq(e.vat, t.vat));
  add("gross", moneyEq(e.gross, t.gross));
  const eb = e.bank ? { sort: e.bank.sort_code, acc: e.bank.account_number } : null;
  const tb = t.bank ? { sort: t.bank.sort_code, acc: t.bank.account_number } : null;
  add("bank_sort_code", bankEq(eb && { sort: eb.sort, acc: null }, tb && { sort: tb.sort, acc: null }));
  add("bank_account", bankEq(eb && { sort: null, acc: eb.acc }, tb && { sort: null, acc: tb.acc }));
  add("line_count", e.lines.length === t.lines.length);
  t.lines.forEach((tl, i) => {
    const el = e.lines[i];
    add("line_description", !!el && looseEq(el.description, tl.description, 0.7));
    add("line_quantity", !!el && el.quantity !== null && Math.abs(el.quantity - tl.quantity) < 1e-6);
    add("line_unit_amount", !!el && el.unit_amount !== null && Math.abs(Math.abs(el.unit_amount) - Math.abs(tl.unit_amount)) <= 0.005);
    add("line_net", !!el && moneyEq(el.net, tl.net));
    add("line_vat_rate", !!el && el.vat_rate !== null && Math.abs(el.vat_rate - tl.vat_rate) <= 0.01);
  });
  return out;
}

export type Tally = Record<string, { correct: number; total: number }>;

export function tally(results: FieldResult[][]): { byField: Tally; correct: number; total: number } {
  const byField: Tally = {};
  let correct = 0;
  let total = 0;
  for (const r of results) {
    for (const f of r) {
      const t = (byField[f.field] ??= { correct: 0, total: 0 });
      t.total++;
      total++;
      if (f.correct) {
        t.correct++;
        correct++;
      }
    }
  }
  return { byField, correct, total };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
