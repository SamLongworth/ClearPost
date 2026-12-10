// Shared types for supplier matching, coding and the checks engine. Everything here is decided by CODE.
// Nothing the model returns can set a check result, a status, a nominal code or a tax type directly.

export type CheckName = "duplicate" | "supplier" | "totals" | "bank" | "sanity";
export const CHECK_ORDER: CheckName[] = ["duplicate", "supplier", "totals", "bank", "sanity"];
/** `na`: the check does not apply to this invoice (for example no bank details printed, and none ever were). */
export type CheckOutcome = "pass" | "warn" | "fail" | "na";

/** One check: the outcome, a short label for the queue, and a plain-English reason for the detail screen. */
export type CheckResult = { check: CheckName; result: CheckOutcome; label: string; reason: string };

export type MatchMethod = "exact" | "normalised" | "vat_number" | "fuzzy" | "archived" | "none";
/** "manual": chosen by a person (recorded by the database when they change the coding); later checks keep it. */
export type CodingSource = "history" | "rule" | "ai" | "manual";

/** A Xero contact as the matcher sees it. */
export type SupplierRecord = {
  id: string;
  name: string;
  taxNumber: string | null;
  active: boolean;
  defaultTaxType: string | null;
};

export type SupplierMatch = { supplier: SupplierRecord | null; method: MatchMethod };

/** A nominal account from the tenant's chart (Xero). */
export type ChartAccount = { code: string; name: string; class: string | null; status: string; taxType: string | null };
export type TaxRate = { taxType: string; name: string; effectiveRate: number | null; status: string; canApplyToExpenses: boolean | null };

export type Coding = {
  source: CodingSource;
  nominal: string;
  /** Header tax type, chosen by code from the line VAT rates and the tenant's tax rates. */
  taxType: string | null;
  confidence: number;
  reason: string;
};

export type InvoiceStatus = "ready" | "needs_review" | "flagged";
export type Decision = { status: InvoiceStatus; label: string; reason: string | null };
