// Fixture data for the product fragments on the marketing page. Everything here is the seeded sample organisation
// (supabase/seed.sql: Hartley & Webb Ltd and its invented suppliers), so no name or figure is real. The fragments
// pass it through the app's own view functions (modules/ap/detail.ts), exactly as the screens do with database rows.
// Dates are fixed, so the page renders the same on every request.
import { formatActivityTime, formatDateTime } from "@/lib/format";
import { arrivalText, auditLine, detailChecks, extractedFields, type AuditEvent, type DetailInvoice } from "@/modules/ap/detail";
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
} as const;

/** Sample invoice CVE-77310 from Calder Valley Energy: arrived by email, read, checked and ready. */
const emailedRow: DetailInvoice = {
  status: "ready",
  supplier_name_raw: "Calder Valley Energy",
  invoice_number: "CVE-77310",
  invoice_date: "2026-12-01",
  due_date: "2026-12-10",
  currency: "GBP",
  net: 862.4,
  vat: 43.12,
  gross: 905.52,
  extraction: { confidence: { supplier_name: 99, invoice_number: 98, invoice_date: 97, due_date: 95, net: 96, vat: 96, gross: 98 } },
};

export const EMAILED_INVOICE = {
  id: "10000000-0000-4000-8000-000000000002",
  reference: emailedRow.invoice_number!,
  supplier: emailedRow.supplier_name_raw,
  amount: "£905.52",
  dueDate: emailedRow.due_date,
  chips: [{ tone: STATUS_DISPLAY.ready.tone, label: STATUS_DISPLAY.ready.label }],
  position: { index: 2, total: 9, prev: "sample-prev", next: "sample-next" },
  // arrivalText() as the app writes it, for an email from the supplier's invented address.
  arrival: arrivalText({ source: "email", receivedAt: "2026-12-01T14:41:09Z", uploader: null, from: "accounts@caldervalleyenergy.example.test" }, formatDateTime),
  fields: extractedFields(emailedRow, null),
} as const;

/**
 * The audit trail of CVE-77310 from arrival to Xero, in the app's own words (auditLine() over the event types and
 * summaries the database writes). The people are the seed's invented users.
 */
const trail: (AuditEvent & { who: string })[] = [
  { created_at: "2026-12-01T14:41:09Z", event_type: "invoice.received", actor_type: "system", detail: null, who: "Clearpost" },
  { created_at: "2026-12-01T14:41:31Z", event_type: "invoice.extracted", actor_type: "system", detail: null, who: "Clearpost" },
  { created_at: "2026-12-01T14:41:33Z", event_type: "invoice.checked", actor_type: "system", detail: null, who: "Clearpost" },
  { created_at: "2026-12-01T16:05:12Z", event_type: "invoice.assigned", actor_type: "user", detail: { summary: "Assigned for approval" }, who: "Rachel Haynes" },
  { created_at: "2026-12-02T09:18:44Z", event_type: "invoice.approved", actor_type: "user", detail: { summary: "Approved" }, who: "Priya Nair" },
  { created_at: "2026-12-02T09:18:45Z", event_type: "invoice.post_requested", actor_type: "user", detail: null, who: "Priya Nair" },
  { created_at: "2026-12-02T09:20:02Z", event_type: "invoice.posted_to_xero", actor_type: "system", detail: { summary: "Posted to Xero as a draft bill" }, who: "Clearpost" },
];

export const AUDIT_TRAIL = {
  invoiceId: EMAILED_INVOICE.id,
  // A fixed "now", so the times never read "Today".
  entries: trail.map((e) => ({ comment: null, when: formatActivityTime(e.created_at, new Date("2026-12-20T12:00:00Z")), what: auditLine(e), who: e.who })),
} as const;
