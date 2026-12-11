import { newFormToken } from "@/lib/marketing/leadServer";
import { GuaranteeLine } from "./OptionalBlocks";
import { SampleInvoice } from "./SampleInvoice";
import { WalkthroughForm } from "./WalkthroughForm";

// Do not change the headline or the sub-headline without telling the owner: every claim in them is in
// docs/landing-claims.md. A plain description, not a pitch.
export const HEADLINE = "Supplier invoices, collected, checked and approved before they reach Xero.";
export const SUBLINE = "It reads invoices from your mailbox, flags changed bank details and holds each one for approval. Nothing posts to Xero until it is approved.";

/**
 * One centred column: the headline, the sub-headline and the form row, then the wide product image. The header,
 * headline, sub-headline and form row are on the first screen at 1440 x 900 and 390 x 844.
 */
export function SignupHero() {
  return (
    <section className="mk-signup" aria-labelledby="signup-title">
      <div className="mk-container">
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
        <SampleInvoice />
      </div>
    </section>
  );
}
