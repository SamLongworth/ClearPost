import { newFormToken } from "@/lib/marketing/leadServer";
import { GuaranteeLine } from "./OptionalBlocks";
import { SampleInvoice } from "./SampleInvoice";
import { WalkthroughForm } from "./WalkthroughForm";

// The headline is 12 words. Do not change it, or the sub-headline or the bullets, without telling the owner:
// every claim here is in docs/landing-claims.md.
export const HEADLINE = "Stop typing in supplier invoices. Catch changed bank details before you pay.";
export const SUBLINE = "Clearpost collects supplier invoices from your mailbox, checks each one, and suggests who should approve it. Nothing reaches Xero until they approve it.";
export const BULLETS = [
  "Invoices are collected from your mailbox, and every one is checked, including for changed bank details.",
  "Clearpost suggests the right approver, and sends it to them inside the portal.",
  "Nothing posts to Xero without approval, and every step is in a full audit record.",
];

/**
 * The page's one job: get the visitor to send the form. Headline, sub-headline and the form come first, so on a
 * phone and a laptop they are all on the first screen; the bullets and the product image follow. From 1024 px the
 * product image sits beside the form.
 */
export function SignupHero() {
  return (
    <section className="mk-signup" aria-labelledby="signup-title">
      <div className="mk-container mk-signup-grid">
        <div className="mk-signup-head">
          <h1 id="signup-title" className="mk-signup-title">
            {HEADLINE}
          </h1>
          <p className="mk-signup-sub">{SUBLINE}</p>
        </div>
        <div id="walkthrough" className="mk-signup-form">
          <WalkthroughForm token={newFormToken()} />
          <GuaranteeLine />
        </div>
        <ul className="mk-bullets">
          {BULLETS.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <SampleInvoice />
      </div>
    </section>
  );
}
