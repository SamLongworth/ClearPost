import { newFormToken } from "@/lib/marketing/leadServer";
import { WalkthroughForm } from "./WalkthroughForm";

/** The request form near the foot of the page. Every "Request a walkthrough" button on the page scrolls here. */
export function WalkthroughSection() {
  return (
    <section id="walkthrough" className="mk-section" aria-labelledby="walkthrough-title">
      <div className="mk-container mk-form-grid">
        <div>
          <h2 id="walkthrough-title">See it on your own invoices.</h2>
          <p className="mk-lead mk-form-lead">Tell us a little about your set-up and we&apos;ll arrange a 20-minute walkthrough. No obligation.</p>
        </div>
        <WalkthroughForm token={newFormToken()} />
      </div>
    </section>
  );
}
