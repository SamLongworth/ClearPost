const ITEMS = [
  { title: "Approval required.", body: "Posting needs a named approver, enforced in the database as well as on screen." },
  { title: "Every action logged.", body: "An append-only log records who did what, to the second." },
  { title: "Two-step verification.", body: "Required for approvers and admins." },
  { title: "Stored in the UK.", body: "Each client's data is kept separate, and bank details are encrypted." },
];

export function Trust() {
  return (
    <section id="security" className="mk-section mk-section-tight" aria-labelledby="trust-title">
      <div className="mk-container">
        <h2 id="trust-title">Built to be audited.</h2>
        <div className="mk-trust">
          {ITEMS.map((i) => (
            <div key={i.title} className="mk-trust-item">
              <h3>{i.title}</h3>
              <p>{i.body}</p>
            </div>
          ))}
        </div>
        <p className="mk-fine">Invoices are read by a sub-processor, listed in our privacy policy.</p>
      </div>
    </section>
  );
}
