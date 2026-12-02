const DOES = [
  "Reads PDFs and photos of supplier invoices.",
  "Suggests nominal codes from your own history.",
  "Runs five checks and shows the result on every invoice.",
  "Creates draft bills in Xero, with the PDF attached, after approval.",
  "Keeps a full log of who did what, and when.",
];
const DOESNT = [
  "Post anything without a named approver.",
  "Pay suppliers or touch your bank account.",
  "Replace Xero or change how you keep your accounts.",
  "Guess when it isn't sure. It flags the invoice for review.",
  "Hide changes. Every edit is recorded.",
];

function List({ items, tone }: { items: string[]; tone: "does" | "doesnt" }) {
  return (
    <ul className="mk-list">
      {items.map((t) => (
        <li key={t}>
          <span className={`mk-square mk-square-${tone}`} aria-hidden="true" />
          {t}
        </li>
      ))}
    </ul>
  );
}

export function DoesDoesnt() {
  return (
    <section className="mk-section" aria-labelledby="scope-title">
      <div className="mk-container">
        <h2 id="scope-title">Clear about what it does, and what it doesn&apos;t.</h2>
        <div className="mk-two">
          <div className="mk-panel">
            <h3>What it does</h3>
            <List items={DOES} tone="does" />
          </div>
          <div className="mk-panel">
            <h3>What it doesn&apos;t do</h3>
            <List items={DOESNT} tone="doesnt" />
          </div>
        </div>
      </div>
    </section>
  );
}
