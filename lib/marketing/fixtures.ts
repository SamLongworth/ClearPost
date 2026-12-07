// Fixture data for the product fragments on the marketing page. Everything here is the seeded sample organisation
// (supabase/seed.sql: Hartley & Webb Ltd and its invented suppliers), so no name or figure is real. The fragments
// pass it through the app's own view functions (modules/ap/detail.ts), exactly as the screens do with database rows.
// Dates are fixed, so the page renders the same on every request.
import { detailChecks, extractedFields, type DetailInvoice } from "@/modules/ap/detail";
import { STATUS_DISPLAY } from "@/modules/ap/status";

/** Sample invoice AFM-0198: the bank details on the invoice differ from the account on file. */
const flaggedRow: DetailInvoice & { id: string; error: string; checks: unknown } = {
  id: "10000000-0000-4000-8000-000000000004",
  status: "flagged",
  supplier_name_raw: "Ashgrove Facilities Management",
  invoice_number: "AFM-0198",
  invoice_date: "2026-12-02",
  due_date: "2026-12-12",
  currency: "GBP",
  net: 3600,
  vat: 720,
  gross: 4320,
  extraction: null,
  error: "The bank details differ from the account on file for this supplier. Confirm with the supplier by phone, using a number you already hold, before paying.",
  // The seed's "bank" checks, as the checks engine writes them.
  checks: {
    results: [
      { check: "duplicate", result: "pass", label: "", reason: "No earlier invoice from this supplier has the same number, or the same amount and date." },
      { check: "supplier", result: "pass", label: "", reason: "Matched to the supplier in Xero." },
      { check: "totals", result: "pass", label: "", reason: "Net plus VAT equals the total, and the lines match." },
      {
        check: "bank",
        result: "fail",
        label: "Bank details differ",
        reason: "The bank details differ from the account on file for this supplier. Confirm with the supplier by phone, using a number you already hold, before paying.",
      },
      { check: "sanity", result: "pass", label: "", reason: "The date, VAT rates and currency are plausible." },
    ],
    label: "Bank details differ",
  },
};

const flaggedChecks = detailChecks(flaggedRow.checks);

export const FLAGGED_INVOICE = {
  id: flaggedRow.id,
  reference: flaggedRow.invoice_number!,
  supplier: flaggedRow.supplier_name_raw,
  amount: "£4,320.00",
  dueDate: flaggedRow.due_date,
  status: flaggedRow.status,
  chips: [{ tone: STATUS_DISPLAY.flagged.tone, label: STATUS_DISPLAY.flagged.label }],
  position: { index: 4, total: 9, prev: "sample-prev", next: "sample-next" },
  error: flaggedRow.error,
  label: flaggedChecks.label,
  checks: flaggedChecks.checks,
  // The display the app stores for bank details read from an invoice (lib/crypto/bank.ts).
  fields: extractedFields(flaggedRow, "Sort code 20-41-77, account ending 4409"),
  /** What the document shows: the supplier's own invoice. */
  document: {
    supplier: "Ashgrove Facilities Management",
    address: ["Unit 4, Ashgrove Park", "Leeds LS12 1AB"],
    number: "AFM-0198",
    date: "2 December 2026",
    due: "12 December 2026",
    billTo: ["Hartley & Webb Ltd", "14 Canal Street", "Manchester M1 3HE"],
    lines: [
      { description: "Office cleaning, November", amount: "2,400.00" },
      { description: "Window cleaning, quarterly", amount: "750.00" },
      { description: "Washroom supplies", amount: "450.00" },
    ],
    net: "3,600.00",
    vat: "720.00",
    total: "4,320.00",
    bank: { name: "Ashgrove Facilities Management", sortCode: "20-41-77", account: "8312 4409" },
  },
} as const;
