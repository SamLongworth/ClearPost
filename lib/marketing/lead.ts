// The walkthrough request: its fields and limits, validated the same way in the browser and on the server
// (docs/leads.md). Plain TypeScript with no imports, so both can use it.

export const ERP_OPTIONS = ["Xero", "Sage", "QuickBooks", "NetSuite", "Microsoft Dynamics 365", "Other"] as const;
export type Erp = (typeof ERP_OPTIONS)[number];

export const LIMITS = { email: 254, phone: 30, erpOther: 100, comment: 500 } as const;

/** The phone number is stored at the top of the comment (the table has no phone column), so the two share the 500. */
export const PHONE_PREFIX = "Phone: ";
export function commentRoom(phone: string | null): number {
  return phone ? LIMITS.comment - PHONE_PREFIX.length - phone.length - 1 : LIMITS.comment;
}
/** What is stored in the comment column: the phone number on the first line, then the visitor's comment. */
export function storedComment(phone: string | null, comment: string | null): string | null {
  if (!phone) return comment;
  return PHONE_PREFIX + phone + (comment ? "\n" + comment : "");
}

export type LeadField = "email" | "phone" | "erp" | "erpOther" | "comment";
export type LeadErrors = Partial<Record<LeadField, string>>;
export type Lead = { email: string; phone: string | null; erp: Erp; erpOther: string | null; comment: string | null };
export type LeadResult = { ok: true; value: Lead } | { ok: false; errors: LeadErrors };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Control characters other than tab, line feed and carriage return.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function text(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Trims and checks every field against the same limits the database enforces. Never throws. */
export function validateLead(raw: Record<string, unknown>): LeadResult {
  const errors: LeadErrors = {};

  const email = text(raw.email).trim();
  if (!email) errors.email = "Enter your work email.";
  else if (email.length > LIMITS.email || !EMAIL.test(email) || CONTROL.test(email)) errors.email = "Enter a valid email address, like name@company.co.uk.";

  let phone: string | null = null;
  const p = text(raw.phone).trim();
  if (p) {
    if (p.length > LIMITS.phone) errors.phone = `Use ${LIMITS.phone} characters or fewer.`;
    else if (!/^[0-9 ()+.\-]+$/.test(p) || p.replace(/\D/g, "").length < 7) errors.phone = "Enter a phone number, like 07700 900123.";
    else phone = p;
  }

  const erpRaw = text(raw.erp).trim();
  const erp = (ERP_OPTIONS as readonly string[]).includes(erpRaw) ? (erpRaw as Erp) : null;
  if (!erp) errors.erp = "Choose your accounting system.";

  let erpOther: string | null = null;
  if (erp === "Other") {
    const v = text(raw.erpOther).trim();
    if (!v) errors.erpOther = "Tell us which system.";
    else if (v.length > LIMITS.erpOther) errors.erpOther = `Use ${LIMITS.erpOther} characters or fewer.`;
    else if (/[\r\n]/.test(v) || CONTROL.test(v)) errors.erpOther = "Use plain text on one line.";
    else erpOther = v;
  }

  const c = text(raw.comment).replace(/\r\n?/g, "\n").trim();
  let comment: string | null = null;
  if (c) {
    if (c.length > commentRoom(phone)) errors.comment = `Use ${commentRoom(phone)} characters or fewer.`;
    else if (CONTROL.test(c)) errors.comment = "Use plain text only.";
    else comment = c;
  }

  if (Object.keys(errors).length || !erp) return { ok: false, errors };
  return { ok: true, value: { email, phone, erp, erpOther, comment } };
}
