// Shared types for the synthetic eval set. Everything in evals/ is fictional:
// suppliers, addresses, VAT and company numbers and bank details are invented and
// not intended to match any real business or account.

export type Result = "pass" | "warn" | "fail" | "na";
export type DocType = "invoice" | "credit_note" | "statement" | "other";
export type Route = "queue" | "other_documents" | "ignored_at_intake";
export type Status = "ready" | "needs_review" | "flagged";
export type MatchMethod = "exact" | "normalised" | "vat_number" | "fuzzy" | "archived" | "none";
export type CodingSource = "history" | "rule" | "ai";
export type Currency = "GBP" | "USD" | "EUR";

export type Line = {
  description: string;
  quantity: number;
  unit_amount: number;
  vat_rate: number; // percent as printed, e.g. 20
  net: number; // negative for discount lines
  vat: number;
};

export type Bank = { sort_code: string; account_number: string };

/** What a correct extraction returns. Amounts on credit notes are NEGATIVE. Header values are as printed. */
export type Truth = {
  doc_type: "invoice" | "credit_note";
  supplier_name: string;
  supplier_address: string;
  invoice_number: string;
  invoice_date: string; // ISO yyyy-mm-dd
  due_date: string | null;
  currency: Currency;
  po_number: string | null;
  payment_terms: string | null;
  vat_number: string | null;
  company_number: string | null;
  net: number;
  vat: number;
  gross: number;
  bank: Bank | null;
  lines: Line[];
};

export type Checks = { duplicate: Result; supplier: Result; totals: Result; bank: Result; sanity: Result };

export type Expected = {
  route: Route;
  /** null when the file is not a queue invoice */
  status: Status | null;
  checks: Checks | null;
  nominal: string | null; // expected nominal code on the invoice (header level)
  nominal_alt: string[]; // other codes that are also acceptable (AI-chosen coding only)
  coding_source: CodingSource | null;
  supplier_match: MatchMethod | null;
  duplicate_of: string | null; // id of the earlier case this duplicates
  /** One line saying why this case is in the set and what the pipeline must not get wrong. */
  notes: string;
};

export type FileFormat = "pdf" | "pdf-scan" | "png" | "jpg" | "pdf-truncated";

export type Case = {
  id: string;
  category: string;
  file: string; // relative to evals/fixtures
  format: FileFormat;
  pages: number;
  truth: Truth | null;
  /** For statements, remittance advice etc.: the doc_type the model should report. */
  doc_type: DocType;
  expected: Expected;
};

export type WorldSupplier = {
  id: string;
  xero_contact_id: string;
  name: string;
  address: string;
  tax_number: string | null;
  company_number: string | null;
  default_nominal: string | null;
  default_tax_type: string | null;
  active: boolean;
  bank: Bank | null; // the verified account on file (null = nothing on file)
};

export type World = {
  today: string;
  chart: { code: string; name: string; type: string; class: string; status: string; tax_type: string }[];
  tax_rates: { tax_type: string; name: string; effective_rate: number; status: string; can_apply_to_expenses: boolean }[];
  tracking: { category: string; option: string }[];
  suppliers: WorldSupplier[];
  coding_history: { supplier_id: string; nominal: string; tax_type: string; uses: number }[];
  coding_rules: { supplier_id: string | null; match_text: string | null; nominal: string; tax_type: string | null }[];
};
