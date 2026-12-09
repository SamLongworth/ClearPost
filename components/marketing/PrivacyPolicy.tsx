import { LIMITS } from "@/lib/marketing/lead";
import { PRIVACY_DRAFT } from "@/lib/marketing/privacy";
import { PLACEHOLDERS as P } from "@/lib/marketing/site";

/*
  The privacy policy (draft). Plain English, written from what the code does (docs/compliance.md, docs/leads.md).
  It is not legal advice. Anything not yet confirmed is a [[...]] placeholder, which fails a production build until
  it is filled in (scripts/deploy-guard.mts). Review with a solicitor before setting PRIVACY_DRAFT to false.
*/

export function PrivacyPolicy() {
  return (
    <article className="mk-legal">
      {PRIVACY_DRAFT && (
        <p className="mk-legal-draft" role="note">
          Draft: this policy has not yet been approved and may change before the site is published.
        </p>
      )}
      <h1>Privacy policy</h1>
      <p className="mk-legal-updated">Last updated: [[POLICY_DATE]]</p>

      <h2>Who we are</h2>
      <p>
        Clearpost is a trading name of {P.companyName}, registered in England and Wales, company number {P.companyNumber}. Registered office: {P.registeredOffice}. We are
        registered with the Information Commissioner&apos;s Office, registration number {P.icoNumber}. For anything about your data, email {P.contactEmail}.
      </p>
      <p>This policy covers this website, including the form you use to request a walkthrough.</p>

      <h2>What the walkthrough form collects</h2>
      <ul>
        <li>Your work email address.</li>
        <li>Your phone number, if you choose to give one (optional, up to {LIMITS.phone} characters). If you do, we will call you to book the walkthrough.</li>
        <li>Your accounting system, and its name if you choose Other (up to {LIMITS.erpOther} characters).</li>
        <li>Anything else you choose to tell us (optional, up to {LIMITS.comment} characters).</li>
        <li>The date and time you sent it.</li>
        <li>
          A keyed hash of your IP address, used only to limit how many requests one connection can send in an hour. We never store the address itself, and the hash cannot be
          turned back into it without our secret key.
        </li>
      </ul>
      <p>We don&apos;t ask for your name, your company or anything else, and we don&apos;t collect anything about you from other sources.</p>

      <h2>Why we use it, and our lawful basis</h2>
      <p>
        We use your email and anything you tell us only to reply to your request and arrange a walkthrough. Our lawful basis is legitimate interests: replying to a business
        enquiry you sent us. We don&apos;t use it for marketing you didn&apos;t ask for, and we don&apos;t sell it or share it with anyone else for their own use.
      </p>

      <h2>How long we keep it</h2>
      <p>We delete a walkthrough request 24 months after we receive it. You can ask us to delete it sooner.</p>

      <h2>Who sees it</h2>
      <p>
        Only the people at {P.companyName} who reply to requests. It is stored in our database, which no other customer and no part of the public website can read.
      </p>

      <h2>Cookies and analytics</h2>
      <p>
        This website sets no cookies, uses no analytics and loads no third-party scripts, so there is no cookie banner. If you sign in to the Clearpost app, it uses cookies
        that are strictly necessary to keep you signed in.
      </p>

      <h2>The companies we use</h2>
      <p>These providers process data for us, under contract and only on our instructions.</p>
      <ul>
        <li>Supabase: our database and file storage, hosted in [[SUPABASE_REGION]].</li>
        <li>Vercel: hosts this website and the app; our server code runs in London.</li>
        <li>Sentry: error reports, with personal details removed, stored in the EU (Germany).</li>
        <li>Anthropic: reads invoices for our customers. It does not receive anything from the walkthrough form.</li>
        <li>Postmark: receives invoices that customers email to Clearpost. It does not receive anything from the walkthrough form.</li>
        <li>Cloudflare: [[CLOUDFLARE_USE]].</li>
      </ul>
      <p>Where a provider handles data outside the UK, we rely on [[TRANSFER_SAFEGUARDS]].</p>

      <h2>Your rights</h2>
      <p>
        You can ask us for a copy of your data, to correct it, to delete it, to restrict how we use it, or object to our using it. Email {P.contactEmail} and we&apos;ll
        reply within one month. If you&apos;re unhappy with how we handle your data, you can complain to the Information Commissioner&apos;s Office at ico.org.uk.
      </p>

      <h2>Changes</h2>
      <p>If we change this policy, we&apos;ll update it here and change the date at the top.</p>
    </article>
  );
}
