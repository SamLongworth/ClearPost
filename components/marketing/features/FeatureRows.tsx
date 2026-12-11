// The feature rows (docs/LANDING_PAGE_SPEC.md section 5): text only, a hairline between rows, the title in the left
// third and the description in the right two thirds from 1024 px, stacked below that. Every sentence is checked
// against the app in docs/landing-claims.md.
export type Feature = {
  title: string;
  /** The description, in paragraphs. Row 2 is two paragraphs so no paragraph has more than four bold phrases. */
  paragraphs: string[];
  /** Key phrases set in semibold, exactly as they appear in the text: never reworded. */
  bold: string[];
};

export const FEATURES: Feature[] = [
  {
    title: "Collected from your mailbox",
    paragraphs: [
      "Supplier invoices arrive in one place. Clearpost reads each one and pulls out the supplier, invoice number, dates, amounts and bank details, so nobody has to type them in. Anything it could not read clearly is marked for a person to check. A repeat of an earlier invoice is flagged, and an emailed document that isn't an invoice, such as a statement, is set aside.",
    ],
    bold: ["nobody has to type them in", "marked for a person to check", "A repeat of an earlier invoice is flagged", "set aside"],
  },
  {
    title: "Checked before you pay",
    paragraphs: [
      "Every invoice goes through the same checks before it can be approved: is it a duplicate, does the supplier match Xero, does net plus VAT equal gross, do the bank details match the supplier's record, and are the date, VAT rate and currency plausible.",
      "If the bank details differ from the supplier's record, the invoice is held and you're told to confirm with the supplier by phone, using a number you already hold.",
    ],
    bold: ["a duplicate", "the supplier match Xero", "net plus VAT equal gross", "the bank details match the supplier's record", "the invoice is held", "confirm with the supplier by phone"],
  },
  {
    title: "Approved by the right person",
    paragraphs: [
      "Each invoice is approved by a named person: an approver in Clearpost, or a budget holder you send it to in the portal. They approve or reject it with the invoice and its checks in front of them. Nothing goes to Xero until it is approved, and then it is created as a draft bill.",
    ],
    bold: ["a named person", "approve or reject", "Nothing goes to Xero until it is approved", "a draft bill"],
  },
  {
    title: "A record of every step",
    paragraphs: ["Every action, from the invoice arriving to the approval, is written to an audit trail that can't be edited. Export it as a file when your accountant or auditor asks."],
    bold: ["an audit trail that can't be edited", "Export it as a file"],
  },
];

/** A paragraph with its key phrases in <strong>. Each phrase is bolded at its first place in the text. */
export function withBold(text: string, bold: string[]): React.ReactNode[] {
  const marks = bold
    .map((phrase) => ({ phrase, at: text.indexOf(phrase) }))
    .filter((m) => m.at >= 0)
    .sort((x, y) => x.at - y.at);
  const out: React.ReactNode[] = [];
  let i = 0;
  for (const m of marks) {
    if (m.at < i) continue;
    out.push(text.slice(i, m.at), <strong key={m.at}>{m.phrase}</strong>);
    i = m.at + m.phrase.length;
  }
  out.push(text.slice(i));
  return out;
}

export function FeatureRows() {
  return (
    <section className="mk-features" aria-labelledby="features-title">
      <div className="mk-container">
        <h2 id="features-title" className="mk-visually-hidden">
          What Clearpost does
        </h2>
        <ol className="mk-feature-rows">
          {FEATURES.map((f) => (
            <li key={f.title} className="mk-feature-row">
              <h3>{f.title}</h3>
              <div className="mk-feature-text">
                {f.paragraphs.map((p) => (
                  <p key={p}>{withBold(p, f.bold)}</p>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** After the rows: the Xero connection line and a second way to the form. */
export function ClosingCall() {
  return (
    <section className="mk-closing" aria-label="Book a walkthrough">
      <div className="mk-container">
        <p className="mk-closing-note">Connected to your Xero within 48 hours of you saying yes.</p>
        <a className="mk-btn" href="#walkthrough">
          Book my 20-minute walkthrough
        </a>
      </div>
    </section>
  );
}
