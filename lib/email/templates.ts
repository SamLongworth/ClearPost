// The emails Clearpost sends, as fixed plain-text templates (docs/department-approval-plan.md, decisions 7, 8).
// Each invoice email carries EXACTLY the invoice number, the supplier name and one link, in fixed wording; the
// invitation carries only the organisation's name and its one-time link. Never amounts,
// bank details or document content, and never an attachment: the types allow nothing else, and render()
// refuses any other field at runtime too. Pure, unit tested.

export type InvoiceEmailData = { invoiceNumber: string | null; supplier: string | null; link: string };

export type InvitationEmailData = { orgName: string; link: string };

/** Stage D, the daily digest: counts only, never which invoices or how much. */
export type DigestEmailData = { orgName: string; waiting: number; flagged: number; link: string };

/** Stage D, organisation alerts: the organisation's name, and for a bank change the supplier's name only. */
export type OrgEmailData = { orgName: string; link: string };
export type SupplierEmailData = { orgName: string; supplier: string | null; link: string };

export type EmailTemplate =
  | { template: "budget_holder_invitation"; data: InvitationEmailData }
  | { template: "approval_requested"; data: InvoiceEmailData }
  | { template: "approval_cancelled"; data: InvoiceEmailData }
  | { template: "approval_decided"; data: InvoiceEmailData; outcome: "approved" | "rejected" }
  | { template: "invoice_assigned"; data: InvoiceEmailData }
  | { template: "posting_failed"; data: InvoiceEmailData }
  | { template: "approval_digest"; data: DigestEmailData }
  | { template: "xero_reconnect"; data: OrgEmailData }
  | { template: "xero_bank_change"; data: SupplierEmailData }
  | { template: "staff_invitation"; data: StaffInvitationData }
  | { template: "password_reset"; data: { link: string } };

/** A staff invitation: the organisation, the role (fixed wording) and the one-time link. */
export type StaffInvitationData = { orgName: string; role: "admin" | "approver" | "viewer"; link: string };
const ROLE_TEXT = { admin: "an admin", approver: "an approver", viewer: "a viewer" } as const;

export type RenderedEmail = { subject: string; text: string; link: string };

const ALLOWED_KEYS = ["invoiceNumber", "supplier", "link"];
const INVITATION_KEYS = ["orgName", "link"];
const DIGEST_KEYS = ["orgName", "waiting", "flagged", "link"];
const SUPPLIER_KEYS = ["orgName", "supplier", "link"];

/** The optional emails (stage D) end with this, so people know they can turn them off. */
const OPTIONAL_FOOTER =
  "You need to sign in to Clearpost with two-step verification to see it. This email cannot change anything, and replies are not read. You can turn this kind of email off in Clearpost under Settings, Notifications.";

function onlyKeys(data: object, allowed: string[], what: string) {
  const extra = Object.keys(data).filter((k) => !allowed.includes(k));
  if (extra.length) throw new EmailContentError(`${what} may hold only ${allowed.join(", ")} (got ${extra.join(", ")}).`);
}

const count = (n: unknown): number => {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 1_000_000) throw new EmailContentError("A count must be a whole number.");
  return n;
};

export class EmailContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailContentError";
  }
}

/** One line, no control characters, bounded: a supplier name can never add lines or headers to an email. */
const CONTROL = new RegExp("[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029]+", "g");

function oneLine(value: string | null, fallback: string, max = 120): string {
  // Control characters (C0, DEL, C1) and the Unicode line and paragraph separators become spaces.
  const v = (value ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return (v || fallback).slice(0, max);
}

/*
  Text that came from a document (the supplier name and invoice number as read off the invoice) is written by
  whoever sent the document, and anyone who knows an intake address can send one. It must never put a usable link
  or address into an email that really comes from Clearpost (security review, finding 9). So, after oneLine:
  anything link-like (a scheme such as https://, "www.", a domain name, or an email address) is replaced with
  "[link removed]", and the result is cut to 60 characters.
*/
const LINK_LIKE = new RegExp(
  [
    "[a-z][a-z0-9+.-]*:\\/\\/\\S*", // anything with a scheme: https://..., ftp://...
    "\\bwww\\.\\S*", // www.example
    "[^\\s@]+@[^\\s@]+", // an email address (or anything with an @ inside a word)
    // A domain name: example.com, evil.example/x. The first label needs two characters so an initial such as
    // "J.Smith" is left alone; a one-letter domain still matches when a path follows (x.co/abc).
    "\\b[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\\.(?:[a-z0-9-]+\\.)*[a-z]{2,24}\\b(?:[/:?#]\\S*)?",
    "\\b[a-z0-9-]+\\.[a-z]{2,24}[/:?#]\\S*",
  ].join("|"),
  "gi",
);

export function documentText(value: string | null, fallback: string, max = 60): string {
  const one = oneLine(value, "", 500);
  const v = one.replace(LINK_LIKE, "[link removed]").replace(/\s+/g, " ").trim();
  if (!v || /^(\[link removed\]\s*)+$/.test(v)) return fallback;
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v;
}

const FOOTER =
  "You need to sign in to Clearpost with two-step verification to see it. This email cannot approve or reject anything, and replies are not read.";

export function renderEmail(email: EmailTemplate): RenderedEmail {
  if (email.template === "budget_holder_invitation") {
    const extraKeys = Object.keys(email.data).filter((k) => !INVITATION_KEYS.includes(k));
    if (extraKeys.length) throw new EmailContentError(`Invitation data may hold only the organisation name and link (got ${extraKeys.join(", ")}).`);
    const org = oneLine(email.data.orgName, "your organisation");
    return {
      subject: `You have been invited to approve invoices for ${org}`,
      text: `${org} has invited you to approve invoices in Clearpost.

Accept the invitation to sign in. If you are new to Clearpost, you will set a password and set up two-step verification:
${email.data.link}

The link works once and expires after 24 hours. If you were not expecting this, you can ignore this email.
`,
      link: email.data.link,
    };
  }
  if (email.template === "staff_invitation") {
    onlyKeys(email.data, ["orgName", "role", "link"], "Invitation data");
    const org = oneLine(email.data.orgName, "your organisation");
    const role = ROLE_TEXT[email.data.role];
    if (!role) throw new EmailContentError("Unknown role.");
    return {
      subject: `You have been invited to ${org} on Clearpost`,
      text: `${org} has invited you to Clearpost as ${role}, to review and approve supplier invoices.

Accept the invitation to sign in. If you are new to Clearpost, you will set a password and set up two-step verification:
${email.data.link}

The link works once and expires after 24 hours. If you were not expecting this, you can ignore this email.
`,
      link: email.data.link,
    };
  }
  if (email.template === "password_reset") {
    onlyKeys(email.data, ["link"], "Password reset data");
    return {
      subject: "Reset your Clearpost password",
      text: `Someone asked to reset the password for this Clearpost account. If it was you, open this link and choose a new password. You will still need your authenticator app to sign in.
${email.data.link}

The link works once and expires after an hour. If you did not ask, ignore this email: your password has not changed.
`,
      link: email.data.link,
    };
  }
  if (email.template === "approval_digest") {
    onlyKeys(email.data, DIGEST_KEYS, "Digest data");
    const org = oneLine(email.data.orgName, "your organisation");
    const waiting = count(email.data.waiting);
    const flagged = count(email.data.flagged);
    const invoices = waiting === 1 ? "1 invoice is" : `${waiting} invoices are`;
    const flaggedLine = flagged === 0 ? "None of them is flagged." : flagged === 1 ? "1 of them is flagged and needs a closer look." : `${flagged} of them are flagged and need a closer look.`;
    return {
      subject: `${org}: ${waiting === 1 ? "1 invoice" : `${waiting} invoices`} waiting for approval`,
      text: `Good morning. ${invoices} waiting for approval in ${org}.\n${flaggedLine}\n\nThe review queue:\n${email.data.link}\n\n${OPTIONAL_FOOTER}\n`,
      link: email.data.link,
    };
  }
  if (email.template === "xero_reconnect") {
    onlyKeys(email.data, INVITATION_KEYS, "Reconnection data");
    const org = oneLine(email.data.orgName, "your organisation");
    return {
      subject: `${org}: reconnect Xero to keep posting invoices`,
      text: `Clearpost has lost its connection to Xero for ${org}. Until an admin reconnects it, approved invoices wait and are not posted, and suppliers and accounts are not updated.\n\nReconnect Xero in Clearpost:\n${email.data.link}\n\n${OPTIONAL_FOOTER}\n`,
      link: email.data.link,
    };
  }
  if (email.template === "xero_bank_change") {
    onlyKeys(email.data, SUPPLIER_KEYS, "Bank change data");
    const org = oneLine(email.data.orgName, "your organisation");
    const supplier = oneLine(email.data.supplier, "(supplier not named)");
    return {
      subject: `${org}: bank details changed in Xero for ${supplier}`,
      text: `The bank details held in Xero for ${supplier} have changed. Invoices from this supplier are flagged until an admin checks the change with the supplier, using contact details you already hold (not ones from an email or invoice), and acknowledges it in Clearpost.\n\nThe suppliers in Clearpost:\n${email.data.link}\n\n${OPTIONAL_FOOTER}\n`,
      link: email.data.link,
    };
  }
  const extra = Object.keys(email.data).filter((k) => !ALLOWED_KEYS.includes(k));
  if (extra.length) throw new EmailContentError(`Email data may hold only the invoice number, supplier and link (got ${extra.join(", ")}).`);
  const number = documentText(email.data.invoiceNumber, "(no invoice number)");
  const supplier = documentText(email.data.supplier, "(supplier not read)");
  const link = email.data.link;
  const facts = `Invoice: ${number}\nSupplier: ${supplier}`;

  switch (email.template) {
    case "approval_requested":
      return {
        subject: `Approval requested: invoice ${number} from ${supplier}`,
        text: `An invoice has been sent to you for approval.\n\n${facts}\n\nOpen it in Clearpost to approve or reject it:\n${link}\n\n${FOOTER}\n`,
        link,
      };
    case "approval_cancelled":
      return {
        subject: `No longer needed: approval of invoice ${number} from ${supplier}`,
        text: `A request for your approval was cancelled, so there is nothing for you to do.\n\n${facts}\n\nYour approval requests in Clearpost:\n${link}\n\n${FOOTER}\n`,
        link,
      };
    case "invoice_assigned":
      return {
        subject: `Assigned to you: invoice ${number} from ${supplier}`,
        text: `An invoice has been assigned to you to review and approve.\n\n${facts}\n\nOpen it in Clearpost:\n${link}\n\n${OPTIONAL_FOOTER}\n`,
        link,
      };
    case "posting_failed":
      return {
        subject: `Not posted to Xero: invoice ${number} from ${supplier}`,
        text: `An approved invoice could not be posted to Xero. The reason is shown on the invoice in Clearpost, where it can be fixed and posted again.\n\n${facts}\n\nOpen it in Clearpost:\n${link}\n\n${OPTIONAL_FOOTER}\n`,
        link,
      };
    case "approval_decided": {
      if (email.outcome !== "approved" && email.outcome !== "rejected") throw new EmailContentError("Unknown outcome.");
      return {
        subject: `Invoice ${number} from ${supplier} was ${email.outcome}`,
        text: `An invoice you sent for approval was ${email.outcome}.\n\n${facts}\n\nOpen it in Clearpost:\n${link}\n\n${FOOTER}\n`,
        link,
      };
    }
    default:
      throw new EmailContentError("Unknown email template.");
  }
}
