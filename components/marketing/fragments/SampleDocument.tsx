import type { FLAGGED_INVOICE } from "@/lib/marketing/fixtures";

type Doc = (typeof FLAGGED_INVOICE)["document"];

/**
 * The supplier's invoice as it would appear in the app's document pane, drawn in HTML from the fixture (the app
 * shows the stored PDF there; the marketing page has no files and makes no requests). Sample data throughout.
 * Everything sits in a narrow column on the left of the page, so where the pane bleeds off the right edge of a
 * crop, only margin is cut.
 */
export function SampleDocument({ doc }: { doc: Doc }) {
  return (
    <div className="mk-doc">
      <div className="mk-doc-col">
        <div className="mk-doc-supplier">{doc.supplier}</div>
        {doc.address.map((l) => (
          <div key={l}>{l}</div>
        ))}
        <div className="mk-doc-title">Invoice</div>
        <dl className="mk-doc-rows">
          <div>
            <dt>Invoice number</dt>
            <dd>{doc.number}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>{doc.date}</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>{doc.due}</dd>
          </div>
        </dl>
        <div className="mk-doc-block">
          <div className="mk-doc-label">Bill to</div>
          {doc.billTo.map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
        <dl className="mk-doc-rows mk-doc-lines">
          {doc.lines.map((l) => (
            <div key={l.description}>
              <dt>{l.description}</dt>
              <dd>{l.amount}</dd>
            </div>
          ))}
        </dl>
        <dl className="mk-doc-rows mk-doc-totals">
          <div>
            <dt>Net</dt>
            <dd>{doc.net}</dd>
          </div>
          <div>
            <dt>VAT at 20%</dt>
            <dd>{doc.vat}</dd>
          </div>
          <div className="mk-doc-total">
            <dt>Total due (GBP)</dt>
            <dd>{doc.total}</dd>
          </div>
        </dl>
        <div className="mk-doc-block mk-doc-bank">
          <div className="mk-doc-label">Please pay to our new account</div>
          <div>{doc.bank.name}</div>
          <div>Sort code {doc.bank.sortCode}</div>
          <div>Account {doc.bank.account}</div>
        </div>
      </div>
    </div>
  );
}
