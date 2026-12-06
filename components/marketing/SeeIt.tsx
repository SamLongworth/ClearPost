import { ProductFrame } from "@/components/marketing/ProductFrame";

// Directly under the hero: the product itself, on the one invoice that shows what Clearpost is for.
export function SeeIt() {
  return (
    <section id="see-it" className="mk-section mk-seeit" aria-labelledby="seeit-title">
      <div className="mk-container">
        <h2 id="seeit-title" className="mk-visually-hidden">
          The invoice screen
        </h2>
        <figure className="mk-figure">
          <ProductFrame
            shot="invoice-detail"
            priority
            alt="The Clearpost invoice screen for sample invoice AFM-0198 from Ashgrove Facilities Management, marked Flagged. A red banner says the bank details differ from the account on file for this supplier. Below it are the extracted fields, then the five checks, with the invoice document beside them. The header shows the sample data label."
          />
          <figcaption>An invoice with a changed bank account, held for review.</figcaption>
        </figure>
      </div>
    </section>
  );
}
