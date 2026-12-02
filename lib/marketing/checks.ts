// The five checks as the landing page describes them (spec section 6.4, with the wording agreed on 2026-12-02 after
// the claims register: docs/landing-claims.md). Each claim is checked against the product there before it is
// published. Plain data, so the tiles, the dialog and the no-JavaScript fallback all read the same text.

export type CheckTone = "pass" | "fail";

export type MarketingCheck = {
  /** URL hash is `#check-${slug}`. */
  slug: string;
  title: string;
  summary: string;
  explanation: string;
  /** Lines of the example card, shown as real text. */
  example: string[];
  exampleStatus: { tone: CheckTone; label: string };
  whatYouSee: string;
};

export const CHECKS: MarketingCheck[] = [
  {
    slug: "duplicates",
    title: "Duplicates",
    summary: "The same invoice never gets paid twice.",
    explanation:
      "Clearpost compares each new invoice with everything it has seen for that supplier. The same file, or the same supplier and invoice number, is flagged for review before anyone reads it again, with the earlier invoice identified.",
    example: ["INV-4471  Ashgrove Facilities Ltd  1,488.00", "Matches INV-4471 received 14 Nov 2026"],
    exampleStatus: { tone: "fail", label: "Flagged" },
    whatYouSee: "The invoice is flagged for review, with the earlier invoice identified.",
  },
  {
    slug: "supplier-match",
    title: "Supplier match",
    summary: "Matched to your Xero contacts.",
    explanation:
      "The supplier name on the invoice is matched against your Xero contacts, ignoring common variations such as Ltd and Limited, capital letters and punctuation. A similar name is marked for review rather than guessed, and so is a supplier Clearpost hasn't seen before.",
    example: ["Pennine Print & Packaging Limited", "Matched to Pennine Print & Packaging Ltd"],
    exampleStatus: { tone: "pass", label: "Matched" },
    whatYouSee: "The matched contact, or a prompt to choose one.",
  },
  {
    slug: "totals",
    title: "Totals",
    summary: "Net plus VAT must equal gross.",
    explanation:
      "Net plus VAT must equal the gross total, and the lines must add up to the net. Differences beyond normal rounding are flagged and shown on the invoice, never quietly corrected.",
    example: ["Net 1,240.00  +  VAT 248.00  =  1,488.00", "Invoice total 1,488.00"],
    exampleStatus: { tone: "pass", label: "Reconciles" },
    whatYouSee: "A pass, or the difference.",
  },
  {
    slug: "bank-details",
    title: "Bank details",
    summary: "A change in bank details holds the invoice.",
    explanation:
      "The bank details on each invoice are compared with those you have paid before. If they change, the invoice is flagged and approval is held until someone confirms the change with the supplier. Bank details are stored encrypted.",
    example: ["Sort code differs from the last 6 invoices", "Approval held"],
    exampleStatus: { tone: "fail", label: "Flagged" },
    whatYouSee: "Approve is disabled until a named person confirms the change.",
  },
  {
    slug: "sense-check",
    title: "Sense check",
    summary: "Dates, currency and amounts tested for typos.",
    explanation:
      "Clearpost looks for the mistakes that slip through manual entry, such as an invoice date a year out, an unexpected currency or an unusual document type.",
    example: ["Invoice date 28 Nov 2027", "More than 31 days ahead"],
    exampleStatus: { tone: "fail", label: "Flagged as a likely typo" },
    whatYouSee: "A warning with the reason, or a pass.",
  },
];

export function checkFromHash(hash: string): number | null {
  const m = /^#check-([a-z-]+)$/.exec(hash);
  if (!m) return null;
  const i = CHECKS.findIndex((c) => c.slug === m[1]);
  return i >= 0 ? i : null;
}

export function hashForCheck(index: number): string {
  return `#check-${CHECKS[index].slug}`;
}
