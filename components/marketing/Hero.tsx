import { Arrow } from "./Arrow";

export function Hero() {
  return (
    <section className="mk-section mk-hero" aria-labelledby="hero-title">
      <div className="mk-container mk-hero-grid">
        <div className="mk-hero-text">
          <h1 id="hero-title">Supplier invoices, read and checked, ready to post in Xero.</h1>
          <p className="mk-lead">Clearpost reads each invoice, checks it against your records and queues it for a named approver. Nothing posts until they say so.</p>
          <div className="mk-hero-actions">
            <a href="#walkthrough" className="mk-btn">
              Request a walkthrough
            </a>
            <a href="#how-it-works" className="mk-link-arrow">
              See how it works <Arrow />
            </a>
          </div>
          <p className="mk-small mk-tertiary">Works with Xero today. Sage is next.</p>
        </div>
        <figure className="mk-hero-visual">
          {/* Stage 4 replaces this frame with the generated screenshot (npm run marketing:screenshots). The marker
              below makes the production build check fail until it is replaced. */}
          <div className="mk-shot" data-placeholder>
            <span className="mk-sample-tag">Sample data</span>
            <p className="mk-shot-note">[[HERO_SCREENSHOT]]</p>
          </div>
        </figure>
      </div>
    </section>
  );
}
