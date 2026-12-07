import { Arrow } from "./Arrow";
import { HeroVisual } from "./fragments/HeroVisual";

export function Hero() {
  return (
    <section className="mk-hero" aria-labelledby="hero-title">
      <div className="mk-container">
        <div className="mk-hero-text">
          <h1 id="hero-title" className="mk-hero-title">
            Every supplier invoice checked before you pay it.
          </h1>
          <p className="mk-hero-lead">Clearpost reads each supplier invoice, runs five checks and holds anything wrong for a named approver.</p>
          <div className="mk-hero-actions">
            <a href="#walkthrough" className="mk-btn mk-btn-lg">
              Request a walkthrough
            </a>
            <a href="#how-it-works" className="mk-link-arrow">
              See how it works <Arrow />
            </a>
          </div>
        </div>
        <HeroVisual />
      </div>
    </section>
  );
}
