// The feature rows (docs/LANDING_PAGE_SPEC.md section 5): text only, a hairline between rows, the title in the left
// third and the description in the right two thirds from 1024 px, stacked below that. Every sentence is checked
// against the app in docs/landing-claims.md.
export const FEATURES = [
  {
    title: "Collected from your mailbox",
    text: "Supplier invoices arrive in one place. Clearpost reads each one and pulls out the supplier, invoice number, dates, amounts and bank details, so nobody has to type them in. Anything it could not read clearly is marked for a person to check. A repeat of an earlier invoice is flagged, and an emailed document that isn't an invoice, such as a statement, is set aside.",
  },
  {
    title: "Checked before you pay",
    text: "Every invoice goes through the same checks before it can be approved: is it a duplicate, does the supplier match Xero, does net plus VAT equal gross, do the bank details match the supplier's record, and are the date, VAT rate and currency plausible. If the bank details differ from the supplier's record, the invoice is held and you're told to confirm with the supplier by phone, using a number you already hold.",
  },
  {
    title: "Approved by the right person",
    text: "Each invoice is approved by a named person: an approver in Clearpost, or a budget holder you send it to in the portal. They approve or reject it with the invoice and its checks in front of them. Nothing goes to Xero until it is approved, and then it is created as a draft bill.",
  },
  {
    title: "A record of every step",
    text: "Every action, from the invoice arriving to the approval, is written to an audit trail that can't be edited. Export it as a file when your accountant or auditor asks.",
  },
] as const;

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
              <p>{f.text}</p>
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
