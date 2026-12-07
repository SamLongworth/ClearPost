// Fixture data for the product fragments on the marketing page. Everything here is the seeded sample organisation
// (supabase/seed.sql: Hartley & Webb Ltd and its invented suppliers), so no name or figure is real. The fragments
// pass it through the app's own view functions (modules/ap/detail.ts), exactly as the screens do with database rows.
// Dates are fixed, so the page renders the same on every request.
import { formatActivityTime } from "@/lib/format";
import type { AuditEntry, VerificationView } from "@/modules/ap/components/detail/InvoiceDetail";
import { detailChecks, extractedFields, type DetailInvoice } from "@/modules/ap/detail";
import { STATUS_DISPLAY } from "@/modules/ap/status";
import type { PortalInvoice } from "@/modules/portal/view";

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

// ---------------------------------------------------------------------------------------------------------------
// Benefit tiles. People are the sample organisation's: R. Haynes (approver, from the seed) and T. Hartley (an
// invented sample admin; the seed's admin account is a real person's, so it is not used on a public page).
// Times are formatted by the app's own functions against a fixed "now", so they never read "Today".


const SAMPLE_NOW = new Date("2026-12-10T12:00:00Z");
const at = (iso: string) => formatActivityTime(iso, SAMPLE_NOW);

/** Tile 1: AFM-0198 after an admin confirmed the new account by phone. */
export const BANK_VERIFIED = {
  invoiceId: FLAGGED_INVOICE.id,
  assignedTo: "R. Haynes",
  verification: {
    display: "Sort code 20-41-77, account ending 4409",
    method: "phone_known_number",
    by: "T. Hartley",
    at: "2026-12-02T10:42:18Z",
    note: "Called Ashgrove on the number in our supplier file. They confirmed the new account.",
    state: "applied",
  } satisfies VerificationView,
  audit: [
    { when: at("2026-12-02T09:12:04Z"), what: "Received", who: "Clearpost", comment: null },
    { when: at("2026-12-02T09:13:00Z"), what: "AFM-0198 held for review: bank details differ", who: "Clearpost", comment: null },
    { when: at("2026-12-02T10:42:18Z"), what: "Bank details verified", who: "T. Hartley", comment: null },
    { when: at("2026-12-02T10:42:31Z"), what: "Checks run again", who: "Clearpost", comment: null },
  ] satisfies AuditEntry[],
};

/** Tile 2: the audit trail of a posted invoice, BP-20481 from Brightwell Packaging Ltd. */
export const POSTED_AUDIT = {
  invoiceId: "10000000-0000-4000-8000-000000000001",
  entries: [
    { when: at("2026-12-03T16:02:31Z"), what: "Received", who: "Clearpost", comment: null },
    { when: at("2026-12-03T16:03:02Z"), what: "Checks run", who: "Clearpost", comment: null },
    { when: at("2026-12-03T16:40:12Z"), what: "Approved", who: "R. Haynes", comment: "Matches PO 4471." },
    { when: at("2026-12-03T16:41:05Z"), what: "Posted to Xero", who: "Clearpost", comment: null },
    { when: at("2026-12-04T09:15:40Z"), what: "Audit trail exported as CSV", who: "R. Haynes", comment: null },
  ] satisfies AuditEntry[],
};

/** Tile 3: BP-20481 approved and posted as a draft bill. */
export const POSTED = {
  approved: { by: "R. Haynes", at: "2026-12-03T16:40:12Z", postRequested: true },
  posting: { state: "done", attempt: 1, postedAt: "2026-12-03T16:41:05Z", error: null, adopted: false, xeroDocumentId: "6c1f0e2a-58d4-4b7e-9a31-2f0d8c5e7b14", xeroMessage: null },
};

// ---------------------------------------------------------------------------------------------------------------
// Bento grid. Same sample organisation and people; nothing here is a real person or real data.

/** Tile 2: AFM-0198 put on hold while the new account is confirmed. */
export const BANK_HELD = {
  assignedTo: "R. Haynes",
  hold: { since: "2026-12-02T09:20:00Z", note: "Waiting for Ashgrove to confirm the new account by phone." },
};

/** Tile 3: a clean invoice (BP-20481): the seed's "ok" checks, through the app's view function. */
export const CLEAN_CHECKS = detailChecks({
  results: [
    { check: "duplicate", result: "pass", label: "", reason: "No earlier invoice from this supplier has the same number, or the same amount and date." },
    { check: "supplier", result: "pass", label: "", reason: "Matched to the supplier in Xero." },
    { check: "totals", result: "pass", label: "", reason: "Net plus VAT equals the total, and the lines match." },
    { check: "bank", result: "pass", label: "", reason: "The bank details match the account on file for this supplier." },
    { check: "sanity", result: "pass", label: "", reason: "The date, VAT rates and currency are plausible." },
  ],
  label: "5 of 5 passed",
}).checks;

/** Tile 4: MO-5521 sent to a budget holder in Marketing, as the portal shows it. */
export const PORTAL_REQUEST: PortalInvoice = {
  request: {
    id: "sample-request",
    state: "pending",
    department: "Marketing",
    requestedBy: "Rachel Haynes",
    requestedAt: "2026-12-04T10:15:00Z",
    note: "Over the usual event budget",
    decidedAt: null,
    decisionComment: null,
    blocker: null,
  },
  invoice: {
    supplier: "Marlowe Office Supplies",
    invoiceNumber: "MO-5521",
    invoiceDate: "2026-12-02",
    dueDate: "2027-01-01",
    currency: "GBP",
    net: 214.9,
    vat: 42.98,
    gross: 257.88,
    docType: "invoice",
    status: "ready",
    hasDocument: true,
    checks: ["duplicate", "supplier", "totals", "bank", "sanity"].map((check) => ({ check, result: "pass" })),
  },
  lines: [],
};

/** Tile 5: what was read from TS-90214, an emailed invoice from Tideway Software Ltd. */
export const EMAILED_FIELDS = extractedFields(
  { status: "ready", supplier_name_raw: "Tideway Software Ltd", invoice_number: "TS-90214", invoice_date: "2026-12-01", due_date: "2026-12-31", currency: "GBP", net: 480, vat: 96, gross: 576, extraction: null },
  null,
);

