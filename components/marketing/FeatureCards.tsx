import { ProductFrame } from "@/components/marketing/ProductFrame";
import type { ShotName } from "@/lib/marketing/product";

type Card = { title: string; text: string; shot: ShotName; width: number; alt: string; fit?: boolean };

// Three cards, alternating sides. Each screenshot is shown at the size the app draws it or larger and runs off the
// right edge of its grey panel. The first two are cropped so little that they bleed by only 16px (the badges and
// text at the right edge must stay readable); the approval bar is wider than the panel and is cut where its helper
// text begins. On a phone every screenshot is scaled to fit the panel instead, so nothing is cut.
const CARDS: Card[] = [
  {
    title: "Changed bank details are flagged before you pay.",
    text: "Clearpost compares the account on each invoice with the one on file for that supplier. If they differ, the invoice is held until someone confirms by phone.",
    shot: "bank-details",
    width: 576,
    fit: true,
    alt: "A red banner reading Bank details differ, saying the details differ from the account on file and to confirm with the supplier by phone before paying. Under it, the check Bank details match supplier record is marked Failed.",
  },
  {
    title: "Five checks on every invoice.",
    text: "Duplicates, supplier match, net plus VAT equals gross, bank details, and date, VAT rate and currency. Each result is shown with the reason.",
    shot: "checks",
    width: 576,
    fit: true,
    alt: "The Checks list for one invoice: Duplicate invoice, Supplier matched in Xero, Net plus VAT equals gross, Date, VAT rate and currency are marked Passed. Bank details match supplier record is marked Failed, with the reason written underneath.",
  },
  {
    title: "A named person approves, then it posts to Xero.",
    text: "Approvers see the invoice and the checks. Nothing posts until they sign off, then Clearpost creates a draft bill in Xero with the PDF attached.",
    shot: "approval-bar",
    width: 760,
    alt: "The approval bar on an invoice that passed its checks: a comment box, the button Approve and post draft bill to Xero, and the note that approving creates a draft bill in Xero with the document attached.",
  },
];

export function FeatureCards() {
  return (
    <section id="feature-cards" className="mk-section" aria-label="What Clearpost shows you">
      <div className="mk-container mk-features">
        {CARDS.map((c, i) => (
          <article key={c.title} className={`mk-feature${i % 2 === 1 ? " mk-feature-flip" : ""}`}>
            <div className="mk-feature-text">
              <h3>{c.title}</h3>
              <p>{c.text}</p>
            </div>
            <ProductFrame shot={c.shot} width={c.width} alt={c.alt} className={c.fit ? "mk-feature-shot mk-fit" : "mk-feature-shot"} />
          </article>
        ))}
      </div>
    </section>
  );
}
