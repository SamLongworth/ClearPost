// The emails Clearpost sends, as fixed plain-text templates (docs/department-approval-plan.md, decisions 7, 8).
// Each invoice email carries EXACTLY the invoice number, the supplier name and one link, in fixed wording; the
// invitation carries only the organisation's name and its one-time link. Never amounts,
// bank details or document content, and never an attachment: the types allow nothing else, and render()
// refuses any other field at runtime too. Pure, unit tested.

export type InvoiceEmailData = { invoiceNumber: string | null; supplier: string | null; link: string };

export type InvitationEmailData = { orgName: string; link: string };

export type EmailTemplate =
  | { template: "budget_holder_invitation"; data: InvitationEmailData }
  | { template: "approval_requested"; data: InvoiceEmailData }
  | { template: "approval_cancelled"; data: InvoiceEmailData }
  | { template: "approval_decided"; data: InvoiceEmailData; outcome: "approved" | "rejected" };

export type RenderedEmail = { subject: string; text: string; link: string };

const ALLOWED_KEYS = ["invoiceNumber", "supplier", "link"];
const INVITATION_KEYS = ["orgName", "link"];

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
  const extra = Object.keys(email.data).filter((k) => !ALLOWED_KEYS.includes(k));
  if (extra.length) throw new EmailContentError(`Email data may hold only the invoice number, supplier and link (got ${extra.join(", ")}).`);
  const number = oneLine(email.data.invoiceNumber, "(no invoice number)");
  const supplier = oneLine(email.data.supplier, "(supplier not read)");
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
