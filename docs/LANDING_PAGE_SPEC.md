# Clearpost marketing site: build spec

The public site at `/` (signed-out visitors) and `/privacy`. Rewritten on 2026-12-07 for the redesign; the design
decisions and their reasons are in `docs/LANDING_REDESIGN.md`, the claims and their proof in `docs/landing-claims.md`,
the walkthrough requests in `docs/leads.md`. This file says what the site is and the rules it must keep.

---

## 0. Read this first

### 0.1 What it is
A short page for a UK finance lead: understand Clearpost (supplier invoices checked before they are paid, posted to
Xero) in under a minute, then request a walkthrough. Product-led: the page shows the app's own screens, rendered from
its components with sample data. It must feel like the same company as the product: precise, calm, flat.

### 0.2 Hard rules
- Flat: no shadows, gradients, glow, blur or glassmorphism. Radius 4 px. No pills, no emoji, no "AI" imagery, no
  stock photos, no left-border accent cards, no parallax, scroll-jacking, video or decorative animation.
- Colour: white and #FAFBFC; text #14181F, #3A4350, #5B6572; 1px #E2E5E9 dividers and borders. Ink blue #23407A only
  for primary buttons, text links, the logo and focus rings. No coloured bands. Status colours only inside app
  fragments, as the app draws them.
- Type: Inter 400, 500 and 600 (600 for marketing headlines only), JetBrains Mono for references and figures. Nothing
  smaller than 14 px anywhere, fragments included.
- Copy: sentence case, British spelling, no em dashes, no exclamation marks, none of these words: AI-powered,
  revolutionise, seamless, effortless, unlock, supercharge, game-changing, next-generation, cutting-edge, bank-grade,
  military-grade, leverage, streamline, "in minutes". No "AI" in the hero. `tests/unit/marketingCopy.test.ts` checks
  the files that hold the words.
- No invented proof: no customers, logos, testimonials, ratings, accuracy or time-saved figures. Never imply FCA
  authorisation.
- No real person or real data in any fixture: only the seeded sample organisation and invented people.
- The only motion is the ticker (section 5), and it stops for reduced motion.

### 0.3 Claims gate
Every factual statement is in `docs/landing-claims.md` with what backs it; ticker and security facts also with the
database rule and the test. A claim that is not true yet is either off the page or behind a flag (section 8). Don't
change copy to hide a gap: report it.

### 0.4 Not to touch
Authentication, sessions, MFA enforcement, RLS, encryption, the Xero integration, the AI pipeline, the proxy beyond
its public allow-list. App components are rendered on the marketing page only through presentational components the
app pages already use (section 6); moving markup into them is done as its own commit, proved by
`screens/html-snapshot.spec.ts` (identical HTML before and after) and the end-to-end suite. Never open `.env` files.
Never push migrations: Sam runs `npm run db:push`.

### 0.5 What Sam supplies (never invented)
| Item | Where | Status |
|---|---|---|
| Company name, number, registered office | `PLACEHOLDERS` in `lib/marketing/site.ts` | `[[...]]` |
| Contact email on the Clearpost domain | `PLACEHOLDERS.contactEmail` | `[[...]]` |
| ICO registration number | `PLACEHOLDERS.icoNumber` | `[[...]]` |
| Privacy policy date, Supabase region, Cloudflare's use, transfer safeguards | `components/marketing/PrivacyPolicy.tsx` | `[[...]]` |
| Approval of the privacy policy (ideally with a solicitor) | `PRIVACY_DRAFT` in `lib/marketing/privacy.ts` | `true` |
| ICO registration, professional indemnity insurance, live email intake | `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE`, `MARKETING_LIVE_INTAKE` | `false` until true |
| Production domain | `NEXT_PUBLIC_SITE_URL` | to set in production |

A production build fails while any of these is outstanding (section 9). Staging builds with them and says so.

---

## 1. Page structure

`/`, in order (header and footer from `components/marketing/MarketingFrame.tsx`):

1. Header: logo; How it works, Features, Security; Log in; Request a walkthrough.
2. Hero (section 3).
3. Benefit tiles (section 4).
4. Ticker (section 5).
5. Features grid, `#features` (section 6).
6. How it works, `#how-it-works`: three steps on white, hairlines between the columns. Step 1 says upload (PDFs or
   photos, one or several) until `MARKETING_LIVE_INTAKE` is on, then mentions forwarding emails.
7. Security, `#security`, "Built to be audited.": seven facts in two columns from 1024 px
   (`lib/marketing/security.ts`), then ICO registration and insurance behind their flags; a fine-print line that
   invoices are read by a sub-processor listed in the privacy policy. No storage location until the hosted region is
   confirmed.
8. The walkthrough form, `#walkthrough` (section 7).
9. Footer: logo, Privacy policy, Contact, Log in; the company line with its placeholders; "Xero is a trademark of
   Xero Limited. Clearpost is not affiliated with or endorsed by Xero."

Every "Request a walkthrough" goes to `#walkthrough`. `/privacy`: the privacy policy (section 10).

## 2. Layout and type
12-column grid, 1200 px content, margins 40 / 32 / 20 px (desktop 1024+, tablet 640+, phone). 120 / 96 / 72 px
between sections, hairlines where two white sections meet. Hero headline 72 / 56 / 40 px, section headings 48 / 40 /
32 px, weight 600. Body 17 px (16 on phones), small 14 px. Details: `docs/LANDING_REDESIGN.md` section 1.

## 3. Hero
"Every supplier invoice checked before you pay it." Subline: "Clearpost reads each supplier invoice, runs five checks
and holds anything wrong for a named approver." The primary button and "See how it works". 40 px below, the flagged
sample invoice AFM-0198 from the app's own components (header band, bank-details banner, extracted fields, checks,
the document beside them), on a #FAFBFC panel, cut by the panel's bottom edge just below the failed check's title (its
description repeats the banner, so it is not shown twice), on a row boundary in the fields card and in a gap in the
document. The composition changes with the window because the app's layout does
(`components/marketing/fragments/HeroVisual.tsx`). The top of the black band is on the first screen at 1280 x 720. A
caption says what it shows.

## 4. Benefit tiles
Three across from 1280 px; one per row with the fragment beside the text from 1024; under it below. (1) "Catch wrong
bank details before you pay": the approval record with the bank details verified by phone, and the audit trail. (2)
"A complete record in one click": the audit trail with Download CSV and Print view (text only on phones). (3) "From
upload to Xero, end to end", or "From email to Xero" when `MARKETING_LIVE_INTAKE` is on: approved and posted to Xero
as a draft bill.

## 5. Ticker
One line under the tiles: the facts in `lib/marketing/ticker.ts`, each backed in the claims register, ICO and
insurance behind their flags. Moves right to left at about 30 px a second after hydration, only without a
reduced-motion preference; pauses on hover, on keyboard focus and with its Pause / Play button. A still, wrapped list
for reduced motion and without JavaScript (`@media (scripting: none)`). One clipped line from the first paint, so
nothing shifts.

## 6. Features grid and product fragments
"Everything between the inbox and Xero.": seven tiles (7+5, 5+7, 4+4+4; tiles 6 and 7 take 6+6 when tile 5 is off)
and a four-item list underneath. Tiles: printable audit trail; bank detail change flag; five checks; named approvers
and department approvals (the approver portal); email in (behind `MARKETING_LIVE_INTAKE`); post to Xero; search every
invoice. Text only where no crop fits at 14 px: search on phones, and from 1024 to 1279 px when tile 5 is on.

Fragments (`components/marketing/fragments/ProductFragment.tsx`):
- The app's presentational components (`modules/ap/components/detail/InvoiceDetail.tsx`,
  `modules/portal/components/PortalInvoice.tsx`, `modules/ap/components/QueueSearchForm.tsx`) with fixtures from
  `lib/marketing/fixtures.ts`, passed through the app's own view functions. One exception, labelled as such: on
  phones the features grid's audit trail uses `CompactAuditTrail`, the same entries stacked, built from the app's
  styles (its three-column rows overlap at that width).
- Server-rendered, no client JavaScript; `inert` and `aria-hidden`, with a text description; plain links
  (`plainLinks`), so Next never prefetches app routes; no requests, no files (the document is drawn in HTML).
- A view per window range (phone, tablet, desktop, wide), each with a fixed layout width, a CSS `zoom` of at least
  14 divided by the smallest text in the crop (live text, sharp at any density) and a measured cut height.
- Crop rules: bleed only off the bottom (and right) edge; never cut through text, a chip, a figure or a button; the key
  element 24 px clear of every cut edge; no overlapping text; no control spilling out of its card; a "Sample data"
  label on every fragment. `tests/marketing/support/crops.ts` checks all of it at seven widths.
- The marketing stylesheet's element rules stop at `.mk-frag`, so the components look exactly as in the app.

## 7. Walkthrough form
Fields: work email (required); accounting system (required: Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365,
Other); "Which system?" (shown and required only for Other, up to 100 characters); "Anything else you'd like us to
know?" (optional, up to 500, with a counter). Button "Request a walkthrough". The note: "We'll reply within one
working day. We use your email and anything you tell us only to respond to this request, and we don't use cookies or
analytics on this page. See our privacy policy." After sending, a plain confirmation in place of the form, no
redirect. Without JavaScript the form posts normally and the endpoint answers with a small HTML page.

Protections (`app/api/marketing/lead/route.ts`, `lib/marketing/lead.ts`, `lib/marketing/leadServer.ts`): the same
validation in the browser and on the server; a honeypot field (filled: success, nothing stored); a signed timestamp
(under 3 seconds or over 2 hours: refused); a rate limit of 5 an hour per keyed IP hash, in the database; no cookies,
no analytics; errors to Sentry without personal data. Without `MARKETING_LEAD_SECRET` the form says it cannot send.

## 8. Flags
Exactly `"true"` turns a flag on; anything else is off.
- `MARKETING_PUBLISHED`: serve the site (otherwise a noindex holding page).
- `MARKETING_LIVE_INTAKE`: the email wording (benefit tile 3, How it works step 1) and features tile 5. Off until
  live email intake (Week 4 stage C) works.
- `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE`: those facts in the ticker and the security list.

## 9. The production check and staging
Production only (`CLEARPOST_ENV=production`); staging builds and serves the same content with a notice.
- Settings (`lib/marketing/publish.ts`, run by `checkDeployConfig` at build and at server start): the four flags each
  set to "true" or "false"; `MARKETING_LEAD_SECRET` at least 32 characters; `NEXT_PUBLIC_SITE_URL` an https address
  with no path.
- Content (run by `scripts/deploy-guard.mts`, the first step of every Vercel build): no double-bracket placeholder in
  `app/(marketing)`, `components/marketing` or `lib/marketing`; `PRIVACY_DRAFT` false.
- Staging (`CLEARPOST_ENV=staging`): a notice at the top of every marketing page, "Staging, draft content. Not for
  publication:" followed by what is still to do (placeholders, the draft privacy policy, flags not yet decided, the
  form's secret if missing). Staging is never indexed: `noindex`, and robots.txt disallows everything.

## 10. Privacy policy
`/privacy`, a plain-English draft (`components/marketing/PrivacyPolicy.tsx`): who we are, what the form collects (the
four fields, the time, a keyed IP hash), why and the lawful basis (legitimate interests), retention (24 months), who
sees it, cookies (none on the site; strictly necessary ones in the app), the providers (Supabase, Vercel, Sentry,
Anthropic, Postmark, Cloudflare), rights and the ICO. It says "Draft" at the top and is noindex while
`PRIVACY_DRAFT` is true. Not legal advice: Sam reviews it, ideally with a solicitor, before setting it to false.

## 11. Lead storage
Migration `20261209000035_marketing_leads.sql`: table `marketing.leads` (email, erp, erp_other, comment, ip_hash,
created_at) in a schema the API does not expose, RLS on with no policies, written only through
`public.marketing_submit_lead` (service role only), which also applies the rate limit. pgTAP:
`supabase/tests/database/220_marketing_leads.test.sql`. Viewing, retention and setup: `docs/leads.md`.

## 12. Routing, SEO and performance
- `proxy.ts` rewrites `/` to the internal `(marketing)/landing` page for signed-out visitors only; signed-in users
  reach the app unchanged. `/privacy`, `/api/marketing/lead`, `/robots.txt` and `/sitemap.xml` are public. The pages
  are rendered per request (the CSP nonce).
- Title "Clearpost | Supplier invoice automation for Xero", the description, Open Graph and Twitter cards with the
  1200 x 630 image, the favicon set, canonical URLs, `lang="en-GB"`. robots.txt and sitemap.xml list only `/` (and
  `/privacy` once approved), and only when indexable. `Organization` structured data waits for the company name.
- Budget, checked with Lighthouse (mobile) on a production build: performance 90 or more, accessibility, best
  practices and SEO 95 or more; CLS 0. `node scripts/lighthouse-marketing.mjs <url> [report.html]`. Last run
  (2026-12-07, landing page): 99 / 100 / 100 / 100, LCP 1.1 s, CLS 0.

## 13. Accessibility
WCAG 2.2 AA: skip link, landmarks, one H1, logical headings; contrast 4.5:1; visible focus (2px ink blue); touch
targets at least 44 px (24 px for links in text); links in running text underlined; every input labelled, errors
announced and summarised; reduced motion respected; fragments hidden from screen readers with a description beside
them. `tests/marketing/a11y.spec.ts`: axe at 390, 768 and 1280 px, and the form's error and Other states, with no
serious or critical violation.

## 14. Tests
- `npm run test:marketing`: three servers, all production builds. Flags off (`playwright.marketing.config.ts`), every
  flag on (`playwright.marketing-flags.config.ts`, `*.flags.spec.ts`), and a staging deployment with made-up settings
  (`playwright.marketing-staging.config.ts`, `*.staging.spec.ts`). Hero, benefit tiles, ticker, features grid (crop
  checks at seven widths), page order, privacy, form and protections, cookies, axe.
- Unit: copy rules, flags, the production check and staging notes, the deployment guard, lead validation and tokens.
- pgTAP for `marketing.leads`; the app's end-to-end suite still passes.

## 15. Environment variables
Names only; see sections 8 and 9 for the rules, `docs/deployment-checklist.md` for where to set them.

| Name | Staging | Production |
|---|---|---|
| `MARKETING_PUBLISHED` | `true` to show the site | required, `true` or `false` |
| `MARKETING_LIVE_INTAKE` | optional (off if unset) | required, `true` or `false` |
| `MARKETING_ICO_REGISTERED` | optional | required, `true` or `false` |
| `MARKETING_PI_INSURANCE` | optional | required, `true` or `false` |
| `MARKETING_LEAD_SECRET` | needed for the form to send | required, 32+ random characters |
| `NEXT_PUBLIC_SITE_URL` | recommended (canonical links) | required, https, no path |
| `CLEARPOST_ENV` | `staging` (already set) | `production` |

## 16. Out of scope
Video, a blog, pricing, case studies, logos, a chatbot, a cookie banner, analytics, a CMS, other languages, pages
for modules that don't exist, and product feature work.
