import { Arrow } from "./Arrow";
import { HeroSequence } from "./HeroSequence";

export function Hero() {
  return (
    <section className="mk-hero" aria-labelledby="hero-title">
      <div className="mk-container mk-hero-grid">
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
        <HeroSequence />
      </div>
    </section>
  );
}
