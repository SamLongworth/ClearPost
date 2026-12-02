import { Arrow } from "./Arrow";

// Generated images, 2x, with their own pixel sizes:
//   invoice-sample    npm run marketing:invoice      (synthetic invoice from the eval generator, fictional supplier)
//   invoice-detail    npm run marketing:screenshots  (the flagged invoice's detail screen in the sample tenant)
// They show the same invoice: AFM-0198 from Ashgrove Facilities Management, held because its bank details differ.
const INVOICE = { width: 1190, height: 1000 };
const DETAIL = { width: 944, height: 1294 };
const INVOICE_ALT =
  "A sample supplier invoice from Ashgrove Facilities Management, invoice AFM-0198, for 4,320.00 pounds including VAT, with bank details at the foot. Synthetic, with a fictional supplier.";
const DETAIL_ALT =
  "The same invoice in Clearpost, sample data. A red banner reads Bank details differ. Four checks show Passed and Bank details match supplier record shows Failed. The Approve button is disabled. Some cards are hidden in this crop.";

export function Hero() {
  return (
    <section className="mk-hero" aria-labelledby="hero-title">
      <div className="mk-container">
        <div className="mk-hero-text">
          <h1 id="hero-title">Supplier invoices, read and checked, ready to post in Xero.</h1>
          <p className="mk-hero-lead">Clearpost reads each invoice, checks it against your records and queues it for a named approver. Nothing posts until they say so.</p>
          <div className="mk-hero-actions">
            <a href="#walkthrough" className="mk-btn mk-btn-inverse">
              Request a walkthrough
            </a>
            <a href="#how-it-works" className="mk-link-arrow mk-link-inverse">
              See how it works <Arrow />
            </a>
          </div>
          <p className="mk-small mk-hero-note">Works with Xero today. Sage is next.</p>
        </div>
        <div className="mk-hero-visual">
          <div className="mk-vis-invoice">
            <picture>
              <source type="image/avif" srcSet="/marketing/invoice-sample.avif" />

              <img src="/marketing/invoice-sample.webp" alt={INVOICE_ALT} width={INVOICE.width} height={INVOICE.height} fetchPriority="high" decoding="async" />
            </picture>
          </div>
          <div className="mk-vis-detail">
            <picture>
              <source type="image/avif" srcSet="/marketing/invoice-detail.avif" />

              <img src="/marketing/invoice-detail.webp" alt={DETAIL_ALT} width={DETAIL.width} height={DETAIL.height} fetchPriority="high" decoding="async" />
            </picture>
            <span className="mk-sample-tag">Sample data</span>
          </div>
        </div>
      </div>
    </section>
  );
}
