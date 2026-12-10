// What a Clearpost invoice becomes in Xero (the field mapping approved on 2026-12-01, docs/week3-plan.md),
// and plain-English, user-fixable reasons for the ways Xero can refuse it. Pure functions, unit tested.

export type PostableLine = {
  description: string | null;
  quantity: number | null;
  unitAmount: number | null;
  net: number | null;
  vat: number | null;
  nominal: string | null;
  taxType: string | null;
  tracking: { category?: string; option?: string } | null;
};

export type PostableInvoice = {
  id: string;
  docType: "invoice" | "credit_note";
  invoiceNumber: string | null;
  invoiceDate: string; // yyyy-mm-dd
  dueDate: string | null;
  currency: string;
  net: number;
  vat: number;
  gross: number;
  contactId: string; // the supplier's Xero ContactID
  nominal: string; // header nominal code
  taxType: string | null; // header tax type
  tracking: { category?: string; option?: string } | null;
  lines: PostableLine[];
};

export type XeroKind = { endpoint: "Invoices" | "CreditNotes"; type: "ACCPAY" | "ACCPAYCREDIT"; idField: "InvoiceID" | "CreditNoteID"; numberField: "InvoiceNumber" | "CreditNoteNumber" };

export function xeroKind(docType: PostableInvoice["docType"]): XeroKind {
  return docType === "credit_note"
    ? { endpoint: "CreditNotes", type: "ACCPAYCREDIT", idField: "CreditNoteID", numberField: "CreditNoteNumber" }
    : { endpoint: "Invoices", type: "ACCPAY", idField: "InvoiceID", numberField: "InvoiceNumber" };
}

/** Our marker in a bill's Reference field, so a retry can recognise a bill it created. */
export const referenceFor = (invoiceId: string) => `Clearpost ${invoiceId}`;

/**
 * The link back to Clearpost. It carries the invoice id and nothing else. Xero refuses a Url with a port
 * ("Custom ports are not allowed in invoice url", live Demo Company run 2026-12-02), so it is sent only for a
 * public https address without a port, and left out otherwise (for example http://localhost:3000).
 */
export function urlFor(invoiceId: string, baseUrl: string | null): string | null {
  if (!baseUrl) return null;
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith("[");
  if (u.protocol !== "https:" || u.port !== "" || local || u.search || u.hash || u.username) return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}/review-queue/${invoiceId}`;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

function xeroLine(l: PostableLine, inv: PostableInvoice, n: number) {
  const net = Math.abs(l.net ?? 0);
  const vat = Math.abs(l.vat ?? 0);
  const qty = l.quantity !== null && l.quantity !== 0 ? Math.abs(l.quantity) : null;
  // Keep the printed quantity and unit price only when they really make up the line amount; otherwise one unit.
  const consistent = qty !== null && l.unitAmount !== null && Math.abs(qty * Math.abs(l.unitAmount) - net) <= 0.01;
  const tracking = l.tracking ?? inv.tracking;
  return {
    Description: (l.description ?? "").trim().slice(0, 4000) || `Line ${n}`,
    Quantity: consistent ? qty : 1,
    UnitAmount: consistent ? r4(Math.abs(l.unitAmount as number)) : r4(net),
    AccountCode: l.nominal ?? inv.nominal,
    ...(l.taxType ?? inv.taxType ? { TaxType: l.taxType ?? inv.taxType } : {}),
    // The supplier's printed VAT, so Xero does not recalculate it (Xero docs: TaxAmount can be overridden).
    TaxAmount: r2(vat),
    ...(tracking?.category && tracking.option ? { Tracking: [{ Name: tracking.category, Option: tracking.option }] } : {}),
  };
}

/** The JSON body for PUT /Invoices (a draft bill) or PUT /CreditNotes (a draft supplier credit note). */
export function buildXeroDocument(inv: PostableInvoice, baseUrl: string | null): Record<string, unknown> {
  const kind = xeroKind(inv.docType);
  const lines = inv.lines.length
    ? inv.lines.map((l, i) => xeroLine(l, inv, i + 1))
    : [xeroLine({ description: `Invoice ${inv.invoiceNumber ?? ""}`.trim(), quantity: 1, unitAmount: inv.net, net: inv.net, vat: inv.vat, nominal: inv.nominal, taxType: inv.taxType, tracking: inv.tracking }, inv, 1)];
  const url = urlFor(inv.id, baseUrl);
  const doc: Record<string, unknown> = {
    Type: kind.type,
    Status: "DRAFT",
    Contact: { ContactID: inv.contactId }, // ContactID only: other fields would change the contact itself
    Date: inv.invoiceDate,
    ...(inv.dueDate && kind.type === "ACCPAY" ? { DueDate: inv.dueDate } : {}),
    CurrencyCode: inv.currency,
    LineAmountTypes: "Exclusive",
    LineItems: lines,
    ...(inv.invoiceNumber ? { [kind.numberField]: inv.invoiceNumber.slice(0, 255) } : {}),
  };
  if (kind.type === "ACCPAY") {
    doc.Reference = referenceFor(inv.id);
    if (url) doc.Url = url;
  }
  return { [kind.endpoint]: [doc] };
}

/** The total we expect Xero to show (credit notes are sent as positive amounts). */
export const expectedTotal = (inv: PostableInvoice) => r2(Math.abs(inv.gross));

/** A file name Xero accepts (no < > : " / \ | ? * + or control characters). */
export function attachmentName(inv: PostableInvoice, mime: string): string {
  const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
  // Brackets too: Xero needs them encoded in the URL, so they are simply left out.
  const base = (inv.invoiceNumber ?? inv.id).replace(/[<>:"/\\|?*+()[\]{}\u0000-\u001F]/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || inv.id;
  return `${base}.${ext}`;
}

// ------------------------------------------------------------------ failure reasons

export type FailureCode =
  | "not_demo"
  | "locked_period"
  | "currency_not_enabled"
  | "tax_type_missing"
  | "contact_archived"
  | "contact_missing"
  | "account_archived"
  | "account_missing"
  | "incomplete"
  | "duplicate_ambiguous"
  | "total_mismatch"
  | "attachment_failed"
  | "rejected"
  | "retries_exhausted";

/** How to correct the invoice itself: a failed invoice is frozen, so it goes back to review first. */
const FIX_HERE = "send the invoice back to review, correct it there and approve it again";

/**
 * Plain-English reasons that say what to fix. A problem in Clearpost's data is fixed by sending the invoice
 * back to review; a problem in Xero is fixed in Xero and then retried. Never contains Xero's own text.
 */
export const FAILURE_REASON: Record<FailureCode, (d?: Record<string, string>) => string> = {
  not_demo: () => "Posting is only allowed to a Xero demo company for now. Nothing was sent to Xero.",
  locked_period: (d) => `The invoice date${d?.date ? ` ${d.date}` : ""} is in a period that is locked in Xero (locked up to ${d?.lock ?? "the lock date"}). Ask your accountant to move the lock date in Xero and retry, or ${FIX_HERE} with a later date.`,
  currency_not_enabled: (d) => `The currency${d?.currency ? ` ${d.currency}` : ""} is not enabled in this Xero organisation. Add it in Xero (Accounting settings, Currencies), then retry.`,
  tax_type_missing: (d) => `The tax rate${d?.taxType ? ` ${d.taxType}` : ""} is not available in this Xero organisation. Add or restore it in Xero and retry, or ${FIX_HERE} with another tax rate.`,
  contact_archived: (d) => `The supplier${d?.name ? ` ${d.name}` : ""} is archived in Xero. Restore the contact in Xero, then retry.`,
  contact_missing: () => "The supplier has no contact in Xero, or it was deleted. Create the contact in Xero, sync Xero in Settings, then retry.",
  account_archived: (d) => `The nominal code${d?.code ? ` ${d.code}` : ""} is archived in Xero. Restore the account in Xero and retry, or ${FIX_HERE} with another code.`,
  account_missing: (d) => `The nominal code${d?.code ? ` ${d.code}` : ""} does not exist in this Xero organisation. Sync Xero in Settings, then ${FIX_HERE} with a current code.`,
  incomplete: () => `The invoice is missing its supplier, date, currency or nominal code, so it cannot be posted. To fix it, ${FIX_HERE}.`,
  duplicate_ambiguous: () => "Xero already has a bill that could be this invoice (same supplier, number, date and total), and Clearpost cannot tell whether it made it. Nothing was created. Check Xero: if that bill is this invoice, reject this invoice here; if not, delete or change the bill in Xero, then retry.",
  total_mismatch: (d) => `A draft bill was created in Xero, but its total (${d?.xero ?? "unknown"}) differs from this invoice (${d?.ours ?? "unknown"}). The draft was kept and nothing was attached. Correct the draft in Xero, then retry: the same draft will be used, not a new one.`,
  attachment_failed: () => "A draft bill was created in Xero, but the document could not be attached. Retry to attach it; the bill will not be created again.",
  rejected: () => "Xero refused the bill. Read Xero's message below, fix the cause in Xero and retry, or send the invoice back to review if the invoice itself needs changing.",
  retries_exhausted: () => "Could not reach Xero after several attempts. Retry when Xero is available; the bill will not be created twice.",
};

/** Maps Xero's own validation message to one of our reasons, when the wording makes it clear. */
export function classifyXeroMessage(message: string): FailureCode {
  const m = message.toLowerCase();
  if (/lock(ed)? (date|period)|period.*lock|end of year lock|before the lock/.test(m)) return "locked_period";
  if (/currency/.test(m)) return "currency_not_enabled";
  if (/tax ?type|tax rate/.test(m)) return "tax_type_missing";
  if (/contact/.test(m) && /archiv/.test(m)) return "contact_archived";
  if (/contact/.test(m) && /(not found|does not exist|no longer exists|invalid)/.test(m)) return "contact_missing";
  if (/account/.test(m) && /archiv/.test(m)) return "account_archived";
  if (/account code/.test(m) && /(not (a )?valid|invalid|does not exist|not found)/.test(m)) return "account_missing";
  return "rejected";
}
