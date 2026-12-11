import { SampleLabel } from "../fragments/ProductFragment";
import { SHOT_SIZES, SHOTS } from "./shots";

// The feature rows (docs/LANDING_PAGE_SPEC.md section 5): text beside a captured screen of the app, alternating
// sides from 1024 px, no cards. Every sentence is in docs/landing-claims.md. A row whose claim is not true of the
// app today is left out (the approver row: Clearpost does not suggest approvers).
export const FEATURES = [
  { shot: "arrival", title: "Collected from your mailbox", text: "Supplier invoices arrive in one place and are read for you, so nobody keys them in." },
  { shot: "checks", title: "Checked before you pay", text: "Bank details are compared with the supplier's account on file, and a change is flagged for review." },
  { shot: "audit", title: "A record of every step", text: "Every action is logged in an audit trail you can export." },
] as const;

const { desktop, phone } = SHOT_SIZES;

export function FeatureRows() {
  return (
    <section className="mk-features" aria-labelledby="features-title">
      <div className="mk-container">
        <h2 id="features-title" className="mk-visually-hidden">
          What Clearpost does
        </h2>
        <ol className="mk-feature-rows">
          {FEATURES.map((f) => {
            const shot = SHOTS.find((s) => s.name === f.shot)!;
            return (
              <li key={f.shot} className="mk-feature-row">
                <div className="mk-feature-text">
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                </div>
                <figure className="mk-feature-media">
                  <SampleLabel />
                  <picture>
                    <source media="(max-width: 639px)" srcSet={`/marketing/features/${f.shot}-phone.webp`} width={phone.width} height={phone.height} />
                    <img src={`/marketing/features/${f.shot}-desktop.webp`} width={desktop.width} height={desktop.height} alt={shot.alt} loading="lazy" decoding="async" />
                  </picture>
                </figure>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/** After the rows: the Xero connection line and a second way to the form. */
export function ClosingCall() {
  return (
    <section className="mk-closing" aria-label="Book a walkthrough">
      <div className="mk-container">
        <p className="mk-closing-note">Connected to your Xero within 48 hours of you saying yes.</p>
        <a className="mk-btn" href="#walkthrough">
          Book my 20-minute walkthrough
        </a>
      </div>
    </section>
  );
}
