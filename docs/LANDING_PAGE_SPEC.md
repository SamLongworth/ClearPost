# Clearpost marketing site: build spec

The public site at `/` (signed-out visitors) and `/privacy`. Rewritten on 2026-12-09: the landing page is now a minimal
sign-up page with one job, to get a visitor to send the form. The earlier page (hero, ticker, animated feature tiles,
security section) is recoverable from the git tag `landing-before-simplify`; its design history is in
`docs/LANDING_REDESIGN.md`. The claims and what backs them are in `docs/landing-claims.md`, the walkthrough requests in
`docs/leads.md`. This file says what the site is and the rules it keeps.

---

## 0. Read this first

### 0.1 What it is
One screen that asks for one thing. A visitor sees the headline, the sub-headline and the form with its button without
scrolling, on a laptop (1440 x 900) and on a phone (390 x 844). Everything else (three bullets, the product image, how it
works, one security line) is there to support the form, below it.

### 0.2 Hard rules
- Black and white. Background white; text #14181F, then #3A4350 and #5B6572; 1px #E2E5E9 borders. The ink blue #23407A
  appears only on the primary button, links, keyboard focus rings and the logo image; at most two ink blue links in text
  (the privacy policy link beside the form and in the footer). No other colour block, no gradient, no shadow, no emoji.
  Two small bends, both on form controls and both measured: their borders are #5B6572 (so the box is visible, 3:1) and
  an invalid field's border is #14181F. The product image is the app's own component and keeps its own status colours.
- No animation or motion of any kind: no ticker, no animated tiles, no pause control, no transition, no smooth
  scrolling, no video. Everything is static. `tests/marketing/landing.spec.ts` checks it.
- Type: Inter 400, 500 and 600. Body copy 16 px or more; nothing anywhere under 14 px, the product image included.
- No navigation. The logo links to the top of the site. The only other links are the privacy policy (beside the form and
  in the footer). The company's details are text. There is no skip link: the header holds one link.
- Copy: sentence case, British spelling, no em dashes, no exclamation marks, none of these words: AI-powered,
  revolutionise, seamless, effortless, unlock, supercharge, game-changing, next-generation, cutting-edge, bank-grade,
  military-grade, leverage, streamline, "in minutes". `tests/unit/marketingCopy.test.ts` checks the files that hold the
  words.
- No invented proof: no customers, logos, testimonials, ratings, counts or figures. Never imply FCA authorisation. No
  real person or real data in any fixture.

### 0.3 Claims gate
Every factual statement on the page is a row in `docs/landing-claims.md`, with whether the feature exists in the app
today and what backs it (a database rule and a test, or "business commitment, not system-verified", owner Sam).
**The site is not live, so the page states its claims as facts, with no fallback wording. Two of them are not built as
worded today (mailbox collection and approver suggestion): see the register.** `MARKETING_CLAIMS_VERIFIED` (section 8)
makes a production build refuse until the owner has checked every claim and set it to `true`.

### 0.4 Not to touch
The app (its pages, behaviour and components), migrations, Postmark, authentication, sessions, MFA, RLS, encryption,
the Xero integration, the AI pipeline, the proxy beyond its public allow-list. Never open `.env` files. Never push
migrations: Sam runs `npm run db:push`.

### 0.5 What Sam supplies (never invented)
| Item | Where | Status |
|---|---|---|
| Company name, number, registered office | `PLACEHOLDERS` in `lib/marketing/site.ts` | `[[...]]` |
| Contact email on the Clearpost domain | `PLACEHOLDERS.contactEmail` | `[[...]]` |
| ICO registration number | `PLACEHOLDERS.icoNumber` | `[[...]]`, shown only with its flag |
| Privacy policy date, Supabase region, Cloudflare's use, transfer safeguards | `components/marketing/PrivacyPolicy.tsx` | `[[...]]` |
| Approval of the privacy policy (ideally with a solicitor) | `PRIVACY_DRAFT` in `lib/marketing/privacy.ts` | `true` |
| ICO registration, professional indemnity insurance | `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE` | `false` until true |
| A first client's quote, with consent | `PROOF_QUOTE` in `lib/marketing/site.ts` | empty |
| A guarantee, if there is one | `GUARANTEE_TEXT` in `lib/marketing/site.ts` | empty |
| Production domain | `NEXT_PUBLIC_SITE_URL` | to set in production |

A production build fails while any of these is outstanding (section 9). Staging builds with them and says so.

---

## 1. Page structure

`/`, in this order (the header and footer come from `components/marketing/MarketingFrame.tsx`):

1. **Header**: the logo, linking to the top. Nothing else.
2. **Headline** (12 words, not to be changed without telling the owner): "Stop typing in supplier invoices. Catch
   changed bank details before you pay."
3. **Sub-headline**: "Clearpost collects supplier invoices from your mailbox, checks each one, and suggests who should
   approve it. Nothing reaches Xero until they approve it."
4. **The form** (section 7): email, accounting system, an optional comment, the button "Book my 20-minute walkthrough",
   then directly under it "We'll reply within 24 hours."; a guarantee line after it if `MARKETING_GUARANTEE_ENABLED`
   is on and the text is written.
5. **Three bullets**:
   - Invoices are collected from your mailbox, and every one is checked, including for changed bank details.
   - Clearpost suggests the right approver, and sends it to them inside the portal.
   - Nothing posts to Xero without approval, and every step is in a full audit record.
6. **The product image** (section 6): the flagged invoice AFM-0198, labelled "Sample data".
7. **How it works**: exactly three steps, then "Connected to your Xero within 48 hours of you saying yes."
   (1) Invoices arrive from your mailbox. (2) Clearpost checks each one. (3) Clearpost suggests an approver, they
   approve, then it goes to Xero as a draft.
8. **A client quote**: nothing unless `MARKETING_PROOF_QUOTE_ENABLED` is on and `PROOF_QUOTE` is filled in.
9. **One security line**: "Security. Two-step verification for every user, each client's data kept separate, and an
   append-only audit log of every action." plus the ICO and insurance statements only when their flags are on.
10. **Footer**: the privacy policy link, then the company's details (company name, number, registered office, contact
    email; the ICO number only with its flag) and the Xero trademark statement.

One deliberate bend of the order above: the bullets (5) come after the form (4), not before it, because with them
before it the form's button is not on the first screen of a 390 x 844 phone.

## 2. Layout and type
- A 1200 px container (20, 32 and 40 px side padding by width). Under 1024 px everything is one column: headline,
  sub-headline, form, bullets, product image. From 1024 px the headline and sub-headline span the top and the form
  (360 px, 440 px from 1280) sits beside the product image, with the bullets under the form.
- Headline 30 / 44 / 48 px, weight 600; sub-headline 17 / 19 / 20 px; body 16 px (17 px from 1024). Form labels and
  inputs 16 px. The smallest text is 14 px (captions, the privacy note, the footer).
- First screen, measured on a production build: at 1440 x 900 the button ends at 715 px and the reply line at 753 px; at
  390 x 844 the button ends at 751 px and the reply line at 787 px. Page height: 1,674 px at 1440 and 2,548 px at 390.

## 6. The product image
The app's own banner and checks components with the fixture invoice (`lib/marketing/fixtures.ts`, the seeded sample
organisation's AFM-0198 from Ashgrove Facilities Management), static, inert, hidden from screen readers, with a
sentence beside it (`components/marketing/SampleInvoice.tsx`, `fragments/ProductFragment.tsx`). Three crops by
width, each cut just below the failed check's title (its description repeats the banner's sentence): under 640 px,
243 px wide at 1.167 times; 640 to 1279 px, 435 px wide at 1.167 times; 1280 px and up, 435 px wide at 1.4 times
(text at 16.8 px). Magnified with CSS zoom, so the text is live and sharp, never a bitmap. No requests are made.

## 7. Walkthrough form
Fields: work email (required); accounting system (required: Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365,
Other); "Which system?" (shown and required only for Other, up to 100 characters); "Anything else we should know?"
(optional, up to 500, with a counter). Button "Book my 20-minute walkthrough"; under it "We'll reply within 24 hours.";
then the small note: "We use your email and anything you tell us only to respond to this request, and we don't use
cookies or analytics on this page. See our privacy policy." After sending, a plain confirmation in place of the form
("We'll reply to <address> within 24 hours."), no redirect. Without JavaScript the form posts normally and the
endpoint answers with a small HTML page.

Protections (`app/api/marketing/lead/route.ts`, `lib/marketing/lead.ts`, `lib/marketing/leadServer.ts`), unchanged: the
same validation in the browser and on the server; a honeypot field (filled: success, nothing stored); a signed
timestamp (under 3 seconds or over 2 hours: refused); a rate limit of 5 an hour per keyed IP hash, in the database; no
cookies, no analytics; errors logged by stage without personal data (`docs/leads.md`). Without `MARKETING_LEAD_SECRET`
the form says it cannot send.

**Lead alert** (optional, off, inactive today). `lib/marketing/leadAlert.ts`: after a request is saved, an email to the
owner with the accounting system, the time and a link to the leads, never the email address or the comment. Behind
`LEAD_ALERT_ENABLED` (default `false`), `LEAD_ALERT_TO` (recipient) and `LEAD_ALERT_LINK` (an https address). The app's
only outbound email path (`lib/email/send.ts`) records messages for signed-in users and delivers nothing until Postmark
sending is built (Week 4, stage D), so there is no transport: only the hook is built, tested with a fixture sender
(`tests/unit/marketingLeadAlert.test.ts`), and turning the flag on is refused by the production check until a
transport exists (`LEAD_ALERT_TRANSPORT_BUILT`). The link cannot point at the single new lead: the save function
(`marketing_submit_lead`, migration 0035) does not return the row's id, and migrations are not touched here. It points
at the leads as a whole.

## 8. Flags
Exactly `"true"` turns a flag on; anything else is off.
- `MARKETING_PUBLISHED`: serve the site (otherwise a noindex holding page).
- `MARKETING_CLAIMS_VERIFIED` (new, default off): the owner's launch switch, set to `true` once every claim on the page
  is true. **A production build refuses to run unless it is `true`.** Staging ignores it.
- `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE`: the ICO and insurance statements in the security line (and the
  ICO number in the footer). Off by default.
- `MARKETING_LIVE_INTAKE`: kept, and still required to be set in production, but it no longer changes the page: the
  mailbox claim is written as fact, so the gate for it is `MARKETING_CLAIMS_VERIFIED`.
- `MARKETING_PROOF_QUOTE_ENABLED` (new, default off): shows the client quote, only if `PROOF_QUOTE` is filled in.
- `MARKETING_GUARANTEE_ENABLED` (new, default off): shows the guarantee line, only if `GUARANTEE_TEXT` is written. No
  guarantee text has been written.
- `LEAD_ALERT_ENABLED` (new, default off): section 7.

## 9. The production check and staging
Production only (`CLEARPOST_ENV=production`); staging builds and serves the same content with a notice.
- Settings (`lib/marketing/publish.ts`, run by `checkDeployConfig` at build and at server start): the four older flags
  each set to "true" or "false"; **`MARKETING_CLAIMS_VERIFIED` exactly "true"**; the optional flags "true" or "false" if
  set, and if "true" their content written; the lead alert's settings if it is on; `MARKETING_LEAD_SECRET` at least 32
  characters; `NEXT_PUBLIC_SITE_URL` an https address with no path.
- Content (run by `scripts/deploy-guard.mts`, the first step of every Vercel build): no double-bracket placeholder in
  `app/(marketing)`, `components/marketing` or `lib/marketing`; `PRIVACY_DRAFT` false.
- Staging (`CLEARPOST_ENV=staging`): a notice at the top of every marketing page, "Staging, draft content, unreleased
  claims." followed by "Not for publication:" and what is still to do (placeholders, the draft privacy policy, flags not
  yet decided, the form's secret if missing). Staging is never indexed: `noindex`, and robots.txt disallows everything.

## 10. Privacy policy
`/privacy`, a plain-English draft (`components/marketing/PrivacyPolicy.tsx`): who we are, what the form collects, why
and the lawful basis, retention (24 months), who sees it, cookies, the providers, rights and the ICO. It says "Draft" at
the top and is noindex while `PRIVACY_DRAFT` is true. It shares the new header and footer. Not legal advice: Sam
reviews it, ideally with a solicitor, before setting it to false.

## 11. Lead storage
Migration `20261209000035_marketing_leads.sql` (and `20261212000038_marketing_leads_ready.sql`): table
`marketing.leads` in a schema the API does not expose, written only through `public.marketing_submit_lead` (service
role only), which also applies the rate limit. Viewing, retention and setup: `docs/leads.md`.

## 12. Routing, SEO and performance
- `proxy.ts` rewrites `/` to the internal `(marketing)/landing` page for signed-out visitors only. `/privacy`,
  `/api/marketing/lead`, `/robots.txt` and `/sitemap.xml` are public. Pages are rendered per request (the CSP nonce).
- Title "Clearpost | Supplier invoice automation for Xero"; description "Clearpost collects supplier invoices from your
  mailbox, checks each one and sends it to an approver before it reaches Xero." (a claim, in the register); Open Graph
  and Twitter cards, the favicon set, canonical URLs, `lang="en-GB"`.
- Budget, checked with Lighthouse (mobile) on a production build: all four categories 95 or more.
  `node scripts/lighthouse-marketing.mjs <url> [report.html]`.

## 13. Accessibility
WCAG 2.2 AA: landmarks, one H1, logical headings; contrast 4.5:1; visible focus (2px ink blue); touch targets at least
44 px (24 px for links in text); links in running text underlined; every input labelled, errors announced and
summarised; the product image hidden from screen readers with a description beside it. `tests/marketing/a11y.spec.ts`:
axe at 390, 768, 1024 and 1440 px, and the form's error and Other states.

## 14. Tests
- `npm run test:marketing`: three servers, all production builds. Flags off (`playwright.marketing.config.ts`), the
  company-fact flags on (`*.flags.spec.ts`), and a staging deployment with made-up settings (`*.staging.spec.ts`).
  `landing.spec.ts`: the words and order, one job and no side paths, the first screen at 1440 x 900 and 390 x 844, no
  horizontal scroll from 360 to 1440 px, the palette, type, and that nothing moves. Also the product image (crops, 14
  px, inert, no requests), the form and its protections, cookies, privacy, axe.
- Unit: copy rules, flags and the optional blocks, the production check and staging notes, the deployment guard, lead
  validation and tokens, the lead alert.

## 15. Environment variables
Names only; see sections 8 and 9 for the rules, `docs/deployment-checklist.md` for where to set them.

| Name | Staging | Production |
|---|---|---|
| `MARKETING_PUBLISHED` | `true` to show the site | required, `true` or `false` |
| `MARKETING_CLAIMS_VERIFIED` | ignored | required, **must be `true`** |
| `MARKETING_LIVE_INTAKE` | optional (off if unset) | required, `true` or `false` (changes nothing on the page) |
| `MARKETING_ICO_REGISTERED` | optional | required, `true` or `false` |
| `MARKETING_PI_INSURANCE` | optional | required, `true` or `false` |
| `MARKETING_PROOF_QUOTE_ENABLED` | optional (off) | optional; `true` needs `PROOF_QUOTE` filled in |
| `MARKETING_GUARANTEE_ENABLED` | optional (off) | optional; `true` needs `GUARANTEE_TEXT` written |
| `LEAD_ALERT_ENABLED`, `LEAD_ALERT_TO`, `LEAD_ALERT_LINK` | optional (off) | optional; refused if on until a transport exists |
| `MARKETING_LEAD_SECRET` | needed for the form to send | required, 32+ random characters |
| `NEXT_PUBLIC_SITE_URL` | recommended | required, https, no path |
| `CLEARPOST_ENV` | `staging` (already set) | `production` |

## 16. Out of scope
Video, a blog, pricing, case studies, logos, a chatbot, a cookie banner, analytics, a CMS, other languages, navigation,
pages for modules that don't exist, and product feature work.
