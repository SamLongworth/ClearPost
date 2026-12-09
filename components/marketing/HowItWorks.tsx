// Exactly three short steps, drawn once and static (docs/LANDING_PAGE_SPEC.md section 5), then the Xero line.
const STEPS = ["Invoices arrive from your mailbox.", "Clearpost checks each one.", "Clearpost suggests an approver, they approve, then it goes to Xero as a draft."];

export function HowItWorks() {
  return (
    <section className="mk-how" aria-labelledby="how-title">
      <div className="mk-container">
        <h2 id="how-title">How it works</h2>
        <ol className="mk-how-steps">
          {STEPS.map((s, i) => (
            <li key={s} className="mk-how-step">
              <span className="mk-how-n" aria-hidden="true">
                {i + 1}
              </span>
              <p>{s}</p>
            </li>
          ))}
        </ol>
        <p className="mk-how-note">Connected to your Xero within 48 hours of you saying yes.</p>
      </div>
    </section>
  );
}
