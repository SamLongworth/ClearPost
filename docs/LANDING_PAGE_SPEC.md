# Clearpost marketing site: build spec

The public site at `/` (signed-out visitors) and `/privacy`. Rewritten on 2026-12-09 as a minimal sign-up page and
revised three times on 2026-12-11 (finally: one centred column, a form row, the flagged invoice's check list as the one product
image, four text-only feature rows with their key phrases in bold). The earlier page (hero, ticker, animated feature tiles,
security section) is recoverable from the git tag `landing-before-simplify`; its design history is in
`docs/LANDING_REDESIGN.md`. The claims and what backs them are in `docs/landing-claims.md`, the walkthrough requests in
`docs/leads.md`. This file says what the site is and the rules it keeps.

---

## 0. Read this first

### 0.1 What it is
A page that asks for one thing. A visitor sees the headline, the sub-headline and the form with its button without
scrolling, on a laptop (1440 x 900) and on a phone (390 x 844), with the real product beside the form. Below it, three
feature rows show the app itself, then a second way to the form.

### 0.2 Hard rules
- Black and white. Background white; text #14181F, then #3A4350 and #5B6572; 1px #E2E5E9 borders. The ink blue #23407A
  appears only on the primary button, links and keyboard focus rings; at most three ink blue links in text (the privacy
  policy link beside the form and in the footer, and the "Add a phone number or note" disclosure). The second button is a link styled as the primary button. No other colour block, no gradient, no shadow, no emoji.
  Two small bends, both on form controls and both measured: their borders are #5B6572 (so the box is visible, 3:1) and
  an invalid field's border is #14181F. The product image is the app itself and keeps its colours (the result chips'
  green and red). It is the only graphic on the page; the logo is, for now, a text wordmark.
- No animation or motion of any kind: no ticker, no animated tiles, no pause control, no transition, no smooth
  scrolling, no video. Everything is static. `tests/marketing/landing.spec.ts` checks it.
- Type: Inter 400, 500 and 600. Body copy 16 px or more; nothing anywhere under 14 px.
- No navigation. The logo links to the top of the site. The only other links are the privacy policy (beside the form and
  in the footer) and the second button, which goes to the form. The company's details are text. There is no skip link: the header holds one link.
- Copy: sentence case, British spelling, no em dashes, no exclamation marks, none of these words: AI-powered,
  revolutionise, seamless, effortless, unlock, supercharge, game-changing, next-generation, cutting-edge, bank-grade,
  military-grade, leverage, streamline, "in minutes". `tests/unit/marketingCopy.test.ts` checks the files that hold the
  words.
- No invented proof: no customers, logos, testimonials, ratings, counts or figures. Never imply FCA authorisation. No
  real person or real data in any fixture.

### 0.3 Claims gate
Every factual statement on the page is a row in `docs/landing-claims.md`, with whether the feature exists in the app
today and what backs it (a database rule and a test, or "business commitment, not system-verified", owner Sam).
**Nothing on the page claims what the app does not do (owner's rule, 2026-12-11): a sentence that is not true is left
out or reworded, and the register says which.** `MARKETING_CLAIMS_VERIFIED` (section 8)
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

`/`, in this order (the header and footer come from `components/marketing/MarketingFrame.tsx`). Revised 2026-12-11, third revision.

1. **Header**: a placeholder text wordmark, "Clearpost" in Inter 600 at 24 px with 20 px above and below, linking to the
   top. Nothing else. The final logo replaces it.
2. **Headline** (a plain description, not a pitch; not to be changed without telling the owner): "Supplier invoices,
   collected, checked and approved before they reach Xero."
3. **Sub-headline**: "It reads invoices from your mailbox, flags changed bank details and holds each one for approval.
   Nothing posts to Xero until it is approved."
4. **The form** (section 7): one row of work email, accounting system and the button, then the reply line, the "Add a
   phone number or note" disclosure and the privacy note.
5. **The product image** (section 6), wide, below the form.
6. **Feature rows** (section 5): four rows of text, a hairline apart. No images, cards or icons.
7. **The Xero line**: "Connected to your Xero within 48 hours of you saying yes.", then a second "Book my 20-minute
   walkthrough" button, a link to `#walkthrough` (the form). No smooth scrolling.
8. **A client quote**: nothing unless `MARKETING_PROOF_QUOTE_ENABLED` is on and `PROOF_QUOTE` is filled in.
9. **One security line**: "Security. Two-step verification for every user, each client's data kept separate, and an
   append-only audit log of every action." plus the ICO and insurance statements only when their flags are on.
10. **Footer**: the privacy policy link, then the company's details (company name, number, registered office, contact
   email; the ICO number only with its flag) and the Xero trademark statement.

## 2. Layout and type
- A 1200 px container (20, 32 and 40 px side padding by width). The hero is one centred column: the headline and
  sub-headline centred, the sub-headline and form 760 px wide at most, the product image 960 px at most. The headline
  may use 960 px from 1024 px: at 48 px it does not fit on two lines in 760 px.
- Headline 30 / 40 / 48 px (line height 36 / 48 / 56), weight 600, two lines from 1024 px. Sub-headline 17 / 18 px on
  26 / 28 px, #3A4350. Body 16 px or more. The smallest text is 14 px (captions, the privacy note, the disclosure link,
  the footer, the "Sample data" label).
- First screen: the logo, headline, sub-headline and form row are above the fold at 1440 x 900 and 390 x 844
  (`tests/marketing/landing.spec.ts`).

## 5. Feature rows
Four rows (`components/marketing/features/FeatureRows.tsx`), text only: no cards, boxes, icons or images.
A 1 px #E2E5E9 hairline between rows and 72 px of space above and below each. From 1024 px the title sits in the left third
(24 px, weight 600) and the description in the right two thirds (17 px, line height 28); below that they stack.

| Row | Title | Description |
| --- | --- | --- |
| 1 | Collected from your mailbox | Supplier invoices arrive in one place. Clearpost reads each one and pulls out the supplier, invoice number, dates, amounts and bank details, so nobody has to type them in. Anything it could not read clearly is marked for a person to check. A repeat of an earlier invoice is flagged, and an emailed document that isn't an invoice, such as a statement, is set aside. |
| 2 | Checked before you pay | Every invoice goes through the same checks before it can be approved: is it a duplicate, does the supplier match Xero, does net plus VAT equal gross, do the bank details match the supplier's record, and are the date, VAT rate and currency plausible. If the bank details differ from the supplier's record, the invoice is held and you're told to confirm with the supplier by phone, using a number you already hold. |
| 3 | Approved by the right person | Each invoice is approved by a named person: an approver in Clearpost, or a budget holder you send it to in the portal. They approve or reject it with the invoice and its checks in front of them. Nothing goes to Xero until it is approved, and then it is created as a draft bill. |
| 4 | A record of every step | Every action, from the invoice arriving to the approval, is written to an audit trail that can't be edited. Export it as a file when your accountant or auditor asks. |

**Key phrases** are set in semibold (600) in the text colour #14181F, as `<strong>`: no other colour, no underline, no
change to the words. Row 2's description is two paragraphs (split before "If the bank details differ"), so no
paragraph has more than four. The phrases are listed with each row in `FeatureRows.tsx`:

- Row 1: "nobody has to type them in", "marked for a person to check", "A repeat of an earlier invoice is flagged", "set aside".
- Row 2: "a duplicate", "the supplier match Xero", "net plus VAT equal gross", "the bank details match the supplier's
  record", "the invoice is held", "confirm with the supplier by phone".
- Row 3: "a named person", "approve or reject", "Nothing goes to Xero until it is approved", "a draft bill".
- Row 4: "an audit trail that can't be edited", "Export it as a file".

Several of the owner's sentences were reworded to what the app does (the approver suggestion does not exist,
duplicates are flagged rather than set aside, only emailed non-invoices are set aside, and so on): each change and its
reason is in `docs/landing-claims.md`.

## 6. The product image
The app's own check list (`ChecksPanel`) for the fixture invoice AFM-0198 (`components/marketing/SampleInvoice.tsx`,
`fragments/ProductFragment.tsx`): all five checks, every row whole, the bank check failed with its reason. The app has
no view that shows the account on file beside the invoice's (stored accounts are keyed hashes), so, as the owner's
brief allowed, the check list is shown instead of a two-column comparison. One element with its own 1 px border and
nothing around it (no mat, no panel). Rendered live and magnified with CSS zoom so its smallest (12 px) text reads at
16 px, sharp at any density. Static, inert, hidden from screen readers, labelled "Sample data", with the one-line
caption "Sample invoice AFM-0198, held by the bank check." Below the form, centred, 960 px wide at most. No requests.

## 7. Walkthrough form
Layout: from 640 px one row of three controls, work email, accounting system and the button; stacked below that. Under
it, "We'll reply within 24 hours.", then a small disclosure link, "Add a phone number or note" (a `<details>`, so it
works without JavaScript), that opens the phone number and comment fields, then the privacy note. An error in either
optional field opens the disclosure, and the error summary lists fields in the order on screen.

Fields: work email (required); phone number (optional, with "If you give a phone number, we'll call you to book in."; 7 to 30 characters of digits, spaces and + ( ) . -); accounting system (required: Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365,
Other); "Which system?" (shown and required only for Other, up to 100 characters); "Anything else we should know?"
(optional, up to 500, with a counter). Button "Book my 20-minute walkthrough". The small note: "We use your email and anything you tell us only to respond to this request, and we don't use
cookies or analytics on this page. See our privacy policy." After sending, a plain confirmation in place of the form
("We'll reply to <address> within 24 hours."), no redirect. Without JavaScript the form posts normally and the
endpoint answers with a small HTML page.

The phone number is stored in its own `phone` column (migration `20261214000040_marketing_leads_phone.sql`, which also gives
`marketing_submit_lead` an optional sixth argument; apply it before deploying this version of the site).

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
(`marketing_submit_lead`, migration 0035) does not return the row's id. It points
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
  `landing.spec.ts`: the words and order, no side paths, the second button, the header wordmark, the centred column and
  form row, the disclosure, the product image below the form, no other graphics, the feature rows' layout (hairlines,
  spacing, type, columns) and bold key phrases (four at most a paragraph), nothing clipped, the first screen at 1440 x 900 and 390 x
  844, no horizontal scroll from 360 to 1440 px, the palette, type, and that nothing moves. `fragment.spec.ts`: the
  check list's five rows whole, 16 px text, live (zoom), nothing around it, 960 px at most, one-line caption, inert, no
  requests. Also the optional phone field, the form and its protections,
  cookies, privacy, axe.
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
