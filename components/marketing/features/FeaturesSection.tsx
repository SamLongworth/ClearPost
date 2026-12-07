import { flagOn } from "@/lib/marketing/site";
import { AUDIT_LOOP, AuditIllustration, BANK_LOOP, BankIllustration, SEARCH_LOOP, SearchIllustration, STEPS_LOOP, StepsIllustration } from "./Illustrations";
import { MotionControl } from "./MotionControl";
import { MotionRunner } from "./MotionRunner";

// "Everything between the inbox and Xero." (docs/LANDING_PAGE_SPEC.md section 6): four tiles, each a headline, a line
// and an animated illustration, then a plain list of the other features. Every statement is in docs/landing-claims.md.
const TILES = [
  { id: "bank", title: "Changed bank details, held", line: "Not approved until someone confirms them with the supplier.", loop: BANK_LOOP, offset: 0, art: <BankIllustration /> },
  { id: "audit", title: "A printable record of every invoice", line: "Who did what and when, to print or download.", loop: AUDIT_LOOP, offset: 2300, art: <AuditIllustration /> },
  { id: "steps", title: "Approved by a named person, then posted", line: "A draft bill in Xero with the PDF attached.", loop: STEPS_LOOP, offset: 4700, art: <StepsIllustration /> },
  { id: "search", title: "Find any invoice by supplier or number", line: "Any status, any date.", loop: SEARCH_LOOP, offset: 6100, art: <SearchIllustration /> },
];

function otherFeatures(email: boolean): string[] {
  return [
    "Five checks on every invoice",
    "Search every invoice by supplier or number",
    "Upload PDFs and photos (PNG or JPEG)",
    ...(email ? ["Forward supplier emails to Clearpost"] : []),
    "Two-step verification for every user",
    "Uploaders can't approve their own invoices",
    "Duplicate detection",
  ];
}

export function FeaturesSection() {
  return (
    <section id="features" className="mk-section mk-features" aria-labelledby="features-title">
      <div className="mk-container">
        <div className="mk-features-head">
          <h2 id="features-title">Everything between the inbox and Xero.</h2>
          <MotionControl />
        </div>
        <ul className="mk-feature-grid">
          {TILES.map((t) => (
            <li key={t.id} className="mk-feature-tile" data-tile={t.id} data-motion-tile="" data-loop={t.loop} data-offset={t.offset}>
              <h3 className="mk-feature-title">{t.title}</h3>
              <p className="mk-feature-line">{t.line}</p>
              {t.art}
            </li>
          ))}
        </ul>
        <ul className="mk-feature-list" aria-label="Also included">
          {otherFeatures(flagOn("MARKETING_LIVE_INTAKE")).map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </div>
      <MotionRunner />
    </section>
  );
}
