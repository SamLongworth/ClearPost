// View model for the invoice detail screen: pure functions over what the database holds, unit tested.
import { formatAmount, formatDate } from "@/lib/format";
import type { InvoiceStatus } from "./status";

export type DetailCheck = { check: string; title: string; result: "pass" | "warn" | "fail" | "na"; resultLabel: string; reason: string; label: string | null };

const CHECK_TITLES: Record<string, string> = {
  duplicate: "Duplicate invoice",
  supplier: "Supplier matched in Xero",
  totals: "Net plus VAT equals gross",
  bank: "Bank details match supplier record",
  sanity: "Date, VAT rate and currency",
};
const RESULT_LABEL = { pass: "Passed", warn: "Check", fail: "Failed", na: "Not applicable" } as const;

/** The checks as stored by the checks engine, in a fixed order, with plain-English titles. */
export function detailChecks(raw: unknown): { checks: DetailCheck[]; label: string | null } {
  const obj = (raw ?? {}) as { results?: unknown; label?: unknown };
  const list = Array.isArray(obj.results) ? obj.results : [];
  const checks = list
    .map((r) => r as { check?: unknown; result?: unknown; reason?: unknown; label?: unknown })
    .filter((r): r is { check: string; result: DetailCheck["result"]; reason?: unknown; label?: unknown } => typeof r.check === "string" && ["pass", "warn", "fail", "na"].includes(r.result as string))
    .map((r) => ({ check: r.check, title: CHECK_TITLES[r.check] ?? r.check, result: r.result, resultLabel: RESULT_LABEL[r.result], reason: typeof r.reason === "string" ? r.reason : "", label: typeof r.label === "string" ? r.label : null }));
  return { checks, label: typeof obj.label === "string" ? obj.label : null };
}

export type DetailInvoice = {
  status: InvoiceStatus;
  supplier_name_raw: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  due_date: string | null;
  currency: string | null;
  net: number | string | null;
  vat: number | string | null;
  gross: number | string | null;
  extraction: { confidence?: Record<string, number> } | null;
};

export type ExtractedField = { label: string; value: string; conf: number | null };

/** The extracted fields with the model's per-field confidence (advisory only, shown small). */
export function extractedFields(inv: DetailInvoice, bankDisplay: string | null): ExtractedField[] {
  const conf = inv.extraction?.confidence ?? {};
  const c = (k: string) => (typeof conf[k] === "number" ? conf[k] : null);
  const money = (v: number | string | null) => (v === null || v === undefined ? "Not read" : formatAmount(v));
  const fields: ExtractedField[] = [
    { label: "Supplier", value: inv.supplier_name_raw ?? "Not read", conf: c("supplier_name") },
    { label: "Invoice number", value: inv.invoice_number ?? "Not read", conf: c("invoice_number") },
    { label: "Invoice date", value: inv.invoice_date ? formatDate(inv.invoice_date) : "Not read", conf: c("invoice_date") },
    { label: "Due date", value: inv.due_date ? formatDate(inv.due_date) : "Not shown", conf: c("due_date") },
    { label: "Net", value: money(inv.net), conf: c("net") },
    { label: "VAT", value: money(inv.vat), conf: c("vat") },
    { label: "Gross", value: money(inv.gross), conf: c("gross") },
  ];
  if (inv.currency !== "GBP") fields.push({ label: "Currency", value: inv.currency ?? "Not shown", conf: null });
  fields.push({ label: "Bank details", value: bankDisplay ?? "None printed", conf: null });
  return fields;
}

/** Whether the primary action could be used, and the one-line explanation shown under it. */
export function approvalState(status: InvoiceStatus, checks: DetailCheck[]): { blocked: boolean; explanation: string } {
  const failed = checks.filter((c) => c.result === "fail");
  if (status === "flagged" || failed.length) {
    const what = failed.map((c) => c.title.toLowerCase());
    return { blocked: true, explanation: what.length ? `Approval is blocked until this is resolved: ${what.join("; ")}.` : "Approval is blocked while the invoice is flagged." };
  }
  if (status === "received" || status === "extracting") return { blocked: true, explanation: "The document is still being read." };
  if (status === "approved" || status === "posting" || status === "posted") return { blocked: true, explanation: "This invoice has already been approved." };
  if (status === "rejected") return { blocked: true, explanation: "This invoice was rejected." };
  if (status === "failed") return { blocked: true, explanation: "Already approved; posting to Xero failed. Retry, or send it back to review to correct it." };
  return { blocked: false, explanation: "" };
}

export type AuditEvent = { created_at: string; event_type: string; actor_type: string; detail: { summary?: unknown } | null };

/** Every invoice event type, in plain words (the audit trail's fallback line and the export's "Event" column). */
export const EVENT_TEXT: Record<string, string> = {
  "invoice.uploaded": "Uploaded",
  "invoice.received": "Received",
  "invoice.extracted": "Fields read from the document",
  "invoice.extraction_failed": "Could not be read",
  "invoice.checked": "Checks run",
  "invoice.checks_rerun": "Checks run again",
  "invoice.duplicate_detected": "Same file as an earlier invoice",
  "invoice.unreadable": "File could not be read",
  "invoice.coding_changed": "Coding changed",
  "invoice.field_edited": "Field corrected",
  "invoice.assigned": "Assigned to an approver",
  "invoice.unassigned": "Assignment removed",
  "invoice.held": "Put on hold",
  "invoice.hold_released": "Hold released",
  "invoice.approved": "Approved",
  "invoice.rejected": "Rejected",
  "invoice.sent_back": "Sent back to review",
  "invoice.post_requested": "Posting to Xero requested",
  "invoice.bank_verified": "Bank details verified",
  "invoice.bank_account_verified": "Verified bank details applied",
  "invoice.bank_verification_failed": "Bank verification could not be applied",
  "invoice.xero_bank_change_acknowledged": "Change of bank details in Xero acknowledged",
  "invoice.approval_requested": "Sent for department approval",
  "invoice.approval_request_cancelled": "Department approval request cancelled",
  "invoice.department_approved": "Approved by the department",
  "invoice.department_rejected": "Rejected by the department",
  "invoice.approval_email_queued": "Approval email queued",
  "invoice.posting_started": "Posting to Xero started",
  "invoice.xero_draft_created": "Draft bill created in Xero",
  "invoice.xero_draft_adopted": "Existing draft bill in Xero matched",
  "invoice.posting_adopted": "Existing draft bill in Xero used",
  "invoice.attachment_added": "Document attached in Xero",
  "invoice.posted_to_xero": "Posted to Xero",
  "invoice.posting_failed": "Posting to Xero failed",
  "invoice.posting_waiting": "Posting waiting for Xero",
  "invoice.posting_retried": "Posting retried",
  "invoice.file_deleted": "Stored document deleted",
  "invoice.audit_exported": "Audit trail exported",
  "invoice.discarded": "Dropped: not an invoice",
};

/** Organisation-level email intake events (no invoice): Settings > Email intake shows these. */
export const EMAIL_EVENT_TEXT: Record<string, string> = {
  "email.received": "Email received",
  "email.accepted": "Email accepted",
  "email.dropped": "Email dropped",
  "email.duplicate": "Duplicate email",
  "email.forwarding_confirmation": "Gmail forwarding confirmation received",
};

/** One audit-trail line: our own summary text, which never contains invoice contents. */
/**
 * How an invoice arrived, in one line, for the header band and the audit export: "By email from
 * accounts@supplier.co.uk, 9 Dec 2026 19:14" or "Uploaded by Sam Longworth, 7 Dec 2026 23:16". The sender is
 * shown while it is kept (30 days); the uploader's name comes from the organisation's member list.
 */
export function arrivalText(a: { source: string | null; receivedAt: string; uploader: string | null; from: string | null }, when: (iso: string) => string): string {
  const at = when(a.receivedAt);
  if (a.source === "email") return `By email${a.from ? ` from ${a.from}` : ""}, ${at}`;
  if (a.source === "upload") return `Uploaded by ${a.uploader ?? "a team member"}, ${at}`;
  return `Received ${at}`;
}

export function auditLine(e: AuditEvent): string {
  const summary = typeof e.detail?.summary === "string" ? e.detail.summary : null;
  return summary ?? EVENT_TEXT[e.event_type] ?? e.event_type;
}

/** Previous and next invoice in the queue order, and this one's position ("4 of 42"). */
export function queuePosition(ids: string[], id: string): { index: number; total: number; prev: string | null; next: string | null } {
  const i = ids.indexOf(id);
  if (i < 0) return { index: 0, total: ids.length, prev: null, next: null };
  return { index: i + 1, total: ids.length, prev: i > 0 ? ids[i - 1] : null, next: i < ids.length - 1 ? ids[i + 1] : null };
}

/** Coding can be changed until an invoice is approved, posted or rejected. */
export const CODING_EDITABLE: InvoiceStatus[] = ["needs_review", "ready", "flagged"];
