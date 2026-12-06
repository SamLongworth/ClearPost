# Clearpost landing page: build spec

Audience for this document: Claude Code, working inside the existing Clearpost project.
Owner: Sam Longworth. Build only after Week 2 Day 3 is committed.
Recommended model: Sonnet 5.5 is fine. Use Opus only for the lead-storage migration and middleware changes (section 14).

---

## 0. Read this first

### 0.1 What this is
A short, public, single-page marketing site for Clearpost, a UK finance automation product. First module: supplier invoice (accounts payable) automation for Xero. The page has two jobs:

1. Make a finance lead understand what Clearpost does in under a minute.
2. Get them to fill in a short form to request a walkthrough.

It is also the first thing a prospect sees before they see the product, so it must feel like the same company as the product: precise, calm, flat, finance-grade. It must not look or sound like AI-generated marketing.

### 0.2 Hard rules (inherited from the product design system, PROJECT_BRIEF.md section 8)
- No shadows, no gradients (including animated gradient backgrounds), no glow, no blur, no glassmorphism.
- No pills. Radii are 2, 3 or 4 px only.
- No emoji, no sparkle or "AI" icons, no robot or brain imagery, no floating abstract shapes, no stock photos of people.
- No left-border accent cards.
- No parallax, scroll-jacking, auto-playing video, Lottie or looping decorative animation.
- Sentence case everywhere. British spelling (organisation, authorise, programme).
- No em dashes in site copy. Use commas, full stops or colons.
- No exclamation marks.
- Banned words and phrases: AI-powered, revolutionise, seamless, effortless, unlock, supercharge, game-changing, next-generation, cutting-edge, bank-grade, military-grade, leverage, streamline, "in minutes" (unless measured), "save X hours" (unless measured).
- Never imply FCA authorisation or regulated activity.
- No invented proof: no customer logos, testimonials, ratings, accuracy percentages, time-saved figures or "trusted by" lines. There are no customers yet.

### 0.3 Claims gate (important)
Every factual claim on the page must be true of the product at the time the page is published. Before writing final copy, read the code and docs (docs/, evals/README.md, the migrations) and build a claims register in `docs/landing-claims.md`: one row per claim, the feature that backs it, and its status (built, partly built, not built). Some features in this copy (email forwarding, posting to Xero, approval enforcement) are built in Week 2 to 4. For any claim that isn't built yet:

- Keep the page behind a build-time flag so it can't ship early (`MARKETING_PUBLISHED=false` makes the site return a noindex, "coming soon" holding page; true serves the real page), and
- list the unbuilt claims in your report to Sam so he decides whether to soften or hold the page.

Decisions recorded 2026-12-02: `MARKETING_PUBLISHED=true` stays blocked until Week 4 stage C (live email intake) is complete; the Xero draft bill claim stays; the supplier match, totals and duplicate copy in 6.4 was reworded to match what the product does (see `docs/landing-claims.md`).

Don't change copy to hide a gap. Report it.

### 0.4 Things you must not touch
- Authentication, session handling, MFA enforcement, RLS policies on any existing table, the encryption code, the Xero integration, the AI pipeline.
- Existing middleware logic beyond adding the marketing routes to the public allow-list (section 14.2). Show Sam the diff.
- Do not open any `.env` file. List new variable names and Sam will add them.
- Don't push migrations. Sam pushes them with `npm run db:push`.

### 0.5 Inputs Sam must provide (never invent these)
| Item | Placeholder in code | Status |
|---|---|---|
| Logo files: wordmark SVG (ink blue and white, text outlined), favicon (lowercase c, white on #23407A), social image | `public/brand/*` | pending, from Claude Design |
| Registered company name | `[[COMPANY_NAME]]` | pending |
| Company number | `[[COMPANY_NUMBER]]` | pending |
| Registered office | `[[REGISTERED_OFFICE]]` | pending |
| Contact email on the Clearpost domain | `[[CONTACT_EMAIL]]` | pending |
| ICO registration number | `[[ICO_NUMBER]]` | pending |
| Production domain | `NEXT_PUBLIC_SITE_URL` | clearpostfinancial.co.uk |

Add a build-time check (script run by `npm run build` when `NODE_ENV=production` and `MARKETING_PUBLISHED=true`) that fails if any `[[...]]` placeholder remains in rendered output.

---

## 1. Page structure at a glance

Single route, about three screens on desktop. Sections in order:

1. Header (sticky)
2. Hero
3. See it (one large product frame, section 5a)
4. How it works (white, hairline dividers between columns)
5. Checks (interactive grid, five tiles)
6. Feature cards (three alternating cards with screenshots, section 5a)
7. What Clearpost does and doesn't do
8. Trust strip
9. Walkthrough form
10. Footer

Anchors: `#see-it`, `#how-it-works`, `#checks`, `#features`, `#security`, `#walkthrough`.

---

## 2. Design tokens

Reuse the product's CSS variables and Tailwind tokens. If the tokens live in the app's global CSS, import the same file; do not duplicate values.

| Token | Value |
|---|---|
| Page background | #FFFFFF (#FAFBFC allowed for a subtle surface) |
| Border and section dividers | #E2E5E9, 1px |
| Border strong (inputs) | #CBD1D8 |
| Text primary | #14181F |
| Text secondary | #3A4350 |
| Text tertiary | #5B6572 |
| Accent (ink blue) | #23407A |
| Accent hover | #16294F |
| Status green / amber / red (squares) | #1E7A4C / #C9831A / #B3261E |

Colour use (revised 2026-12-06): black and white. Sections are separated by space and 1px #E2E5E9 dividers; there are no coloured bands or blocks anywhere. Ink blue is used only for the primary "Request a walkthrough" button (header, hero and form), the logo and text links. The green, amber and red squares in the checks grid are the one other colour. A test scans every element's background and fails if ink blue appears on anything but the button. No second brand colour.

### Typography
- Inter via `next/font` (self-hosted, `display: swap`), weights 400 and 500 only. JetBrains Mono for figures, references and examples.
- Tabular numerals on anything numeric.
- Desktop scale: H1 52/56, H2 34/40, H3 20/28, body 17/28, small 14/20. Tablet: H1 42/46, H2 30/36. Mobile (390): H1 34/38, H2 26/32, body 16/26.
- H1 and H2 weight 500, letter-spacing -0.02em. No bold weights above 500. No all caps except an optional 12px tracked eyebrow label, if used.

### Layout
- Max content width 1120 px, centred. 12-column grid, 24 px gutters desktop, 16 px mobile.
- Section vertical padding: 96 px desktop, 72 px tablet, 56 px mobile.
- Page edge padding: 32 px desktop, 20 px mobile.
- Breakpoints: 640, 1024, 1280.

### Buttons and inputs
- Primary button: height 44 px, padding 0 20 px, background #23407A, white text 15px weight 500, radius 4, hover #16294F, focus ring 2px #23407A with 2px offset. No shadow.
- Secondary: text link in ink blue with an arrow icon, underline on hover.
- Inputs: height 44, radius 4, 1px #CBD1D8 border, white background, 15px text. Focus: 2px #23407A outline. Error: 1px #B3261E border plus text below.
- Icons: use the same icon library the app uses. Outline style only.

---

## 3. Header

- Left: wordmark (ink blue SVG), links to `/`.
- Centre or right: text links How it works, Checks, Security (smooth scroll to anchors, respecting reduced motion).
- Right: "Log in" text link (to the existing login route), then the primary button "Request a walkthrough" (scrolls to `#walkthrough`).
- Height 64 px, white, 1px bottom border #E2E5E9. Sticky.
- Mobile: wordmark left, button right; the three section links collapse into a simple full-width panel opened by a "Menu" text button (not a hamburger icon). "Log in" is inside the panel and also visible as a text link in the footer.

---

## 4. Hero

Layout (plain, white, 2026-12-04): text only, on the page background, one column, left-aligned inside the container. No image, no animation, no motion. H1 in #14181F at 56 px on desktop (48 px from 640 px, 36 px on a phone), weight 500; subline in #3A4350; an ink blue primary button with white text and the plain text link See how it works in ink blue.

Copy:
- H1: **Supplier invoices, read and checked, ready to post in Xero.**
- Subline (18px, text secondary): Clearpost reads each invoice, checks it against your records and queues it for a named approver. Nothing posts until they say so.
- Primary button: Request a walkthrough (scrolls to `#walkthrough`).
- Secondary link: See how it works (scrolls to `#how-it-works`).
- Small line below (14px, tertiary): Works with Xero today. Sage is next.

Three lines under the buttons (#5B6572, 16 px, below the subline in the hierarchy; the Xero line is 14 px, same colour):
- Every invoice is checked against your records before it reaches Xero.
- Changed bank details are flagged before you pay.
- Nothing posts until a named person approves.

There is no hero visual. The site is deliberately plain, so it does not read as an AI product.

How it works is a white section like the others, with 1px dividers between its three columns.

Don't use the Xero logo or colours anywhere. Write "Xero" as text only.

---

## 5. How it works (white)

Full-width band, background #23407A, text white, muted text #C9D3E8. Contents within the 1120 container.

- H2: **From inbox to Xero in three steps.**
- Three columns on desktop (stacked on mobile), each with a mono step number (01, 02, 03), a H3 and a 2 to 3 line description. Thin 1px dividers (rgba not allowed; use #3A5590) between columns.

1. **Invoices arrive.** Forward supplier emails to your Clearpost address, or upload files. PDFs and photos both work.
2. **Read and checked.** Clearpost reads the supplier, dates, lines and totals, suggests the nominal code from your own history and runs five checks.
3. **Approved and posted.** A named approver reviews anything flagged and signs off. Clearpost then creates a draft bill in Xero with the PDF attached.

No animation in v1.

---

## 5a. The product on the page (2026-12-06)

The app screens were redesigned (black top bar, number strip, invoice detail with the document beside the fields, approver portal), so every screenshot is retaken from the new app. The style stays black and white; ink blue appears in a screenshot only where the app itself draws it.

### Screenshots (`npm run marketing:screens`)
`screens/marketing-screenshots.spec.ts`, run with `playwright.screens.config.ts` (its own dev server on port 3106, local Supabase only, AI in fixture mode). Output goes to `public/marketing/product/` with a `manifest.json` of CSS sizes (the PNGs are 2x), read by `lib/marketing/product.ts`. Stop any other `next dev` for this folder first (Next allows one).

| File | What it shows | Used |
|---|---|---|
| `review-queue.png` | Review queue with the number strip (1280 px window) | not on the page yet |
| `invoice-detail.png` | Flagged invoice AFM-0198, document on the right (1040 px window) | See it |
| `bank-details.png` | The red banner and the failed bank-details check, stacked | card 1 |
| `checks.png` | The five checks list | card 2 |
| `approval-bar.png` | The approval action bar, left part | card 3 |
| `portal.png` | The approver portal on a phone (390 px) | not on the page yet |

Safeguards, because these end up on a public page:
- Local Supabase only; the seeded sample organisation (Hartley & Webb). Every capture first checks that the "Sample data" label is visible (the portal has none) and that no test data (E2E numbers, test suppliers, a `.test` address, the dev password) is anywhere on the page; the run stops if there is any.
- The documents shown are synthetic invoices drawn from the seeded figures, never uploaded files. The script attaches them to three sample invoices and links one sample supplier, locally.
- The run uses the installed Chrome (it has the PDF viewer). The development-only Next.js badge is hidden.
- Text stays at the size the app draws it: the invoice screen is taken in a 1040 px window and shown in a 1040 px frame; the crops are shown at natural size or larger. On a phone the three card screenshots are scaled to fit their panel (so nothing is cut), which makes their text about 12 to 13 px.

### Product frame (`components/marketing/ProductFrame.tsx`)
A flat frame: 1px #E2E5E9 border, 4px radius, white, no shadow, on a #EEF0F3 panel with padding (40 px, 20 px on a phone) and `overflow: hidden`, so a screenshot wider than the panel bleeds off its edge instead of shrinking. Next `Image` with explicit width and height from the manifest (no layout shift), quality 90, honest alt text describing what is on screen. #EEF0F3 is the one tint allowed besides white and the dividers.

### See it (`#see-it`)
Directly under the hero, no divider between them. One frame at the full content width (1120, so a 1040 px screenshot) showing `invoice-detail.png`, with the caption beneath: "An invoice with a changed bank account, held for review." Visually hidden h2 "The invoice screen". Below 1120 px the frame clips the screenshot rather than scaling it down.

### Feature cards (`#features`)
Three full-width cards between the checks section and "does and doesn't", sides alternating (text left, text right, text left); on a phone text first, screenshot below. Each card: a white text panel (headline 32 px, paragraph 18 px; 26 px on a phone) and a #EEF0F3 panel with the screenshot running off its right edge.

1. "Changed bank details are flagged before you pay." Clearpost compares the account on each invoice with the one on file for that supplier. If they differ, the invoice is held until someone confirms by phone. (`bank-details.png`)
2. "Five checks on every invoice." Duplicates, supplier match, net plus VAT equals gross, bank details, and date, VAT rate and currency. Each result is shown with the reason. (`checks.png`)
3. "A named person approves, then it posts to Xero." Approvers see the invoice and the checks. Nothing posts until they sign off, then Clearpost creates a draft bill in Xero with the PDF attached. (`approval-bar.png`)

Cards 1 and 2 are wider than their panel by only 16 px, so the badges and text at the right edge stay readable. Card 3's crop is cut where the helper text begins.

Nothing in the screenshots is a real customer, invoice or figure: all of it is the seeded sample organisation, and the frames say so through the "Sample data" label in the app header.

---

## 6. Checks grid (the interactive section)

- H2: **Five checks on every invoice.**
- Subline: Select a check to see how it works.

### 6.1 Tiles
Five tiles in a 6-column grid: first row three tiles (each spanning 2 columns), second row two tiles (each spanning 3). Tablet: two columns, last tile spans both. Mobile: one column. Gap 16 px (so a scaled tile never overlaps a neighbour).

Each tile is a `<button type="button">`: white background, 1px #E2E5E9 border, radius 4, padding 20, min-height 120. Contents: a 10x10 px green square (#1E7A4C, radius 2), the title (16px weight 500), and a one-line summary (14px, secondary).

| Tile | One-line summary |
|---|---|
| Duplicates | The same invoice never gets paid twice. |
| Supplier match | Matched to your Xero contacts. |
| Totals | Net plus VAT must equal gross. |
| Bank details | A change in bank details holds the invoice. |
| Sense check | Dates, currency and amounts tested for typos. |

### 6.2 Hover behaviour
- Hover (pointer devices only, `@media (hover: hover)`): the tile scales to 1.03 around its centre and the border changes to #23407A. Transition 180 ms, `ease`, on `transform` and `border-color` only. `z-index` raised so it sits above neighbours. No shadow. Neighbouring tiles must not move (use `transform`, not width or margin).
- Keyboard focus-visible: same border colour change plus a 2px #23407A outline with 2px offset. Scale applies on focus too.
- Reduced motion (`prefers-reduced-motion: reduce`): no scale and no transition. Keep the border change.

### 6.3 Open behaviour (click, Enter or Space)
Opens an in-page detail panel, a modal dialog built with `@radix-ui/react-dialog` (already in the stack) for the focus trap, scroll lock, Escape handling and ARIA.

- Backdrop: flat #14181F at 40% opacity, no blur. Clicking it closes the panel.
- Panel: white, 1px #CBD1D8 border, radius 4, no shadow. Desktop: centred, width 720 px, max-height 80 vh, internal scroll only if needed. Padding 32.
- Animation: the panel grows from the clicked tile's rectangle to its final size and position (FLIP technique, measure the tile's `getBoundingClientRect()`, animate `transform` from tile to panel), 240 ms ease-out. Content fades in over the last 120 ms. Closing reverses it in 200 ms back toward the tile. Reduced motion: no animation, instant open and close.
- Mobile (below 640 px): the panel fills the screen as a sheet with a sticky header holding the title and a Close button. No FLIP animation; a simple 200 ms fade.
- Panel content, in order: small label "Check 2 of 5" (12px, tertiary, mono), title (H2 size 28), explanation (17px, 2 to 3 sentences), an example block (6.4), a "What you see" line, and at the bottom Previous, Next and Close controls. Previous and Next cycle through the five checks without closing the panel (cross-fade the content, 120 ms).
- Close: Escape, the Close button (text "Close" with an x icon), backdrop click.
- Focus: on open, focus moves to the Close button; on close, focus returns to the tile that opened it.
- Deep links: opening sets the URL hash (`#check-duplicates`, `#check-supplier-match`, `#check-totals`, `#check-bank-details`, `#check-sense-check`) with `history.pushState`; the browser Back button closes the panel; loading the page with a hash opens that panel.

### 6.4 Panel content (final copy; verify against the claims register first)

Each example is a small component (a screenshot only in the feature cards, section 5a): a `CheckExample` card with a light-grey (#FAFBFC) background, 1px border, mono 13px text, and status squares in the product's three colours. Content stays as real text so it is accessible and readable by search engines.

**1. Duplicates**
- Explanation: Clearpost compares each new invoice with everything it has seen for that supplier. The same file, or the same supplier and invoice number, is flagged for review before anyone reads it again, with the earlier invoice identified.
- Example: `INV-4471  Ashgrove Facilities Ltd  1,488.00` / `Matches INV-4471 received 14 Nov 2026` / red square: Flagged.
- What you see: The invoice is flagged for review, with the earlier invoice identified.

**2. Supplier match**
- Explanation: The supplier name on the invoice is matched against your Xero contacts, ignoring common variations such as Ltd and Limited, capital letters and punctuation. A similar name is marked for review rather than guessed, and so is a supplier Clearpost hasn't seen before.
- Example: `Pennine Print & Packaging Limited` / `Matched to Pennine Print & Packaging Ltd` / green square: Matched.
- What you see: The matched contact, or a prompt to choose one.

**3. Totals**
- Explanation: Net plus VAT must equal the gross total, and the lines must add up to the net. Differences beyond normal rounding are flagged and shown on the invoice, never quietly corrected.
- Example: `Net 1,240.00  +  VAT 248.00  =  1,488.00` / `Invoice total 1,488.00` / green square: Reconciles.
- What you see: A pass, or the difference.

**4. Bank details**
- Explanation: The bank details on each invoice are compared with those you have paid before. If they change, the invoice is flagged and approval is held until someone confirms the change with the supplier. Bank details are stored encrypted.
- Example: `Sort code differs from the last 6 invoices` / `Approval held` / red square: Flagged.
- What you see: Approve is disabled until a named person confirms the change.

**5. Sense check**
- Explanation: Clearpost looks for the mistakes that slip through manual entry, such as an invoice date a year out, an unexpected currency or an unusual document type.
- Example: `Invoice date 28 Nov 2027` / `More than 31 days ahead` / red square: Flagged as a likely typo.
- What you see: A warning with the reason, or a pass.

(If the built sanity check doesn't test amounts against a supplier's normal range, don't claim it. The copy above deliberately doesn't.)

### 6.5 No-JavaScript fallback
Tiles are buttons and need JavaScript. Add a `<noscript>` block directly after the grid listing the five checks with their full explanations as plain text, so the content is always reachable and indexable.

---

## 7. What Clearpost does and doesn't do

- H2: **Clear about what it does, and what it doesn't.**
- Two columns on desktop (stacked on mobile), each in a white surface with a 1px border and 4 px radius, 32 px padding. Headings: "What it does" and "What it doesn't do" (H3). Lists use plain text with 12px status-style squares (green for does, neutral grey #CBD1D8 for doesn't). No icons, no ticks and crosses.

What it does:
- Reads PDFs and photos of supplier invoices.
- Suggests nominal codes from your own history.
- Runs five checks and shows the result on every invoice.
- Creates draft bills in Xero, with the PDF attached, after approval.
- Keeps a full log of who did what, and when.

What it doesn't do:
- Post anything without a named approver.
- Pay suppliers or touch your bank account.
- Replace Xero or change how you keep your accounts.
- Guess when it isn't sure. It flags the invoice for review.
- Hide changes. Every edit is recorded.

---

## 8. Trust strip

- H2: **Built to be audited.**
- Four items in a row (two by two on tablet, stacked on mobile). Each: H3 (16px weight 500) and 2 lines of 15px secondary text. 1px top border divider, no boxes.

1. **Approval required.** Posting needs a named approver, enforced in the database as well as on screen.
2. **Every action logged.** An append-only log records who did what, to the second.
3. **Two-step verification.** Required for approvers and admins.
4. **Stored in the UK.** Each client's data is kept separate, and bank details are encrypted.

Below the four items, a single 13px tertiary line: Invoices are read by a sub-processor, listed in our privacy policy. Don't claim all processing happens in the UK. The database and files are in London; the language model is Anthropic's API.

Each of the four items must pass the claims gate (section 0.3).

---

## 9. Walkthrough form

Section on white with the 1px divider above it, like every other section. Two columns on desktop: left text, right form; stacked on mobile. Every "Request a walkthrough" button on the page (header, hero, mobile bar) scrolls to `#walkthrough`.

Left:
- H2: **See it on your own invoices.**
- Text: Tell us a little about your set-up and we'll arrange a 20-minute walkthrough. No obligation.

Form fields (revised 2026-12-06; labels above inputs):
1. Work email (required, email, max 254)
2. Accounting system (required dropdown): Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365, Other
3. Which system? (text, shown and required only when Other is chosen, max 100 characters)
4. Anything else you'd like us to know? (optional textarea, max 500 characters, with a counter)

Below the button: We'll reply within one working day. We use your email and anything you tell us only to respond to this request, and we don't use cookies or analytics on this page. See our privacy policy (linking to /privacy).

Button: "Request a walkthrough"; "Sending" while the request is in flight.

### 9.1 Behaviour
- Client-side validation with Zod, shared with the server. Errors inline below each field in #B3261E 14px, and an error summary at the top of the form with `role="alert"`. Don't validate until blur or submit.
- Submit disabled while sending, label changes to "Sending".
- Success: the form is replaced by a confirmation panel, H3 "Thanks, we have your request." with the line "We'll reply to {email} within one working day." Focus moves to the confirmation heading. No confetti, no animation.
- Failure (network or server): inline message above the button: "Something went wrong and your request wasn't sent. Please try again or email [[CONTACT_EMAIL]]." Keep the entered values.
- No redirect: the form is replaced by the confirmation on the same page.
- Without JavaScript the form posts normally to the same endpoint, which answers with a small plain HTML page (the confirmation, or the errors with a link back). A `<noscript>` copy of the Which system? field means the Other choice still works.

### 9.2 Server endpoint
`POST /api/marketing/lead` (Node runtime, server only):
1. Validate with the shared validator in `lib/marketing/lead.ts` (the same code runs in the browser). Trim and length-limit every field (email 254, which system 100, comment 500).
2. Honeypot: a visually hidden field named `website` that real users never fill (hidden with CSS and `aria-hidden`, `tabindex=-1`, `autocomplete=off`). If filled, return 200 with the normal success response and store nothing.
3. Time check: the form includes a signed timestamp token issued at render; reject (generic error) if the submission arrives in under 3 seconds or the token is older than 2 hours.
4. Rate limit: 5 submissions per hour per IP hash, using the same rate-limit approach the app already uses (or a small table-based limiter). Enforced in the database, inside the insert function, so concurrent requests cannot slip past it. Return 429 with a plain message.
5. Insert into the isolated lead store (section 10).
6. Return a generic JSON success. Never echo database errors.
7. Log failures to Sentry without personal data.

No CAPTCHA in v1. If spam appears, add Cloudflare Turnstile and tell Sam.

---

## 10. Lead storage

Leads are marketing data, not tenant data, and must never be reachable from the app's tenant roles.

New migration (next number after the current highest; Sam pushes it):

- Schema `marketing` (not exposed through the Supabase API; confirm the exposed-schemas setting excludes it).
- Table `marketing.leads`: `id uuid pk default gen_random_uuid()`, `email text`, `erp text` (check constraint on the six values), `erp_other text` (max 100; present exactly when erp is Other), `comment text` (optional, max 500, trimmed, null when blank; untrusted text, never fed to any model or rendered as HTML), `ip_hash text` (HMAC-SHA256 with a server-side secret, never the raw IP), `created_at timestamptz default now()`.
- The schema is not exposed through the API, so the route inserts through `public.marketing_submit_lead(...)`, a security-definer function that only `service_role` may execute. It also applies the rate limit.
- RLS enabled, no policies, and all privileges on the schema and table revoked from `anon`, `authenticated` and `public`. Only the service role (used by the server route) can insert or read.
- pgTAP tests: anon and authenticated cannot select, insert, update or delete; the service role can insert; constraints reject bad values.
- Retention: a note in `docs/compliance.md` says leads are deleted after 24 months. The deletion job itself is not built yet.

The route handler uses the service-role client. Make sure the service role key is only ever imported in server-only modules (`import "server-only"`). If the app already has a server-only admin client, reuse it. Never expose the key to the browser.

Notifications: until Sam has a work mailbox, there is no email notification. Sam reads leads in the Supabase table editor. `docs/leads.md` explains how to view them. When Postmark or a mailbox is set up later, add a notification email. Do not build that now.

---

## 11. Footer

- Wordmark (small), then three text links: Privacy policy, Contact (mailto `[[CONTACT_EMAIL]]`), Log in.
- Line: Clearpost is a trading name of [[COMPANY_NAME]], registered in England and Wales, company number [[COMPANY_NUMBER]]. Registered office: [[REGISTERED_OFFICE]]. ICO registration: [[ICO_NUMBER]].
- Line: Xero is a trademark of Xero Limited. Clearpost is not affiliated with or endorsed by Xero.
- No social icons.

---

## 12. Legal pages

- `/privacy`: draft a plain-English privacy policy in the same visual style. Cover: who we are, what the website form collects, why, lawful basis (legitimate interests for B2B enquiries), retention (24 months), who sees it, sub-processors (Sentry, Supabase, Vercel, Anthropic, Postmark and Cloudflare) and where, and how to exercise rights. Mark the page clearly in the code as DRAFT and make the production check fail if the `DRAFT` marker is still present when `MARKETING_PUBLISHED=true`. Sam must review it (ideally with a solicitor) before publishing. You are not providing legal advice.
- Cookies: the page sets no cookies and loads no third-party scripts, so no cookie banner is needed. State this in the privacy policy. If analytics are added later, use a cookieless tool (e.g. Plausible) and update the policy. Don't add analytics in v1.
- Terms of service: not needed for the marketing page. Don't create one.

---

## 13. SEO, metadata and performance

- `lang="en-GB"`.
- Title: `Clearpost | Supplier invoice automation for Xero` (under 60 characters).
- Meta description (under 155 characters): `Clearpost reads supplier invoices, checks them against your records and queues them for approval before posting to Xero.`
- Open Graph and Twitter card: title, description, 1200 by 630 social image provided by Sam (flat #23407A with the white wordmark).
- Favicon set from Sam's files: `favicon.ico`, SVG favicon, Apple touch icon, 192 and 512 px PNGs, `site.webmanifest`.
- `sitemap.xml`, `robots.txt`, canonical URL. JSON-LD limited to `Organization` (name, URL, logo). No review, rating or product-offer markup.
- When `MARKETING_PUBLISHED` is not true: `noindex, nofollow` and robots disallow.
- Performance budget for the landing route: JavaScript under 100 KB gzipped; LCP under 2.0 s on mobile throttled; CLS 0; Lighthouse 90 or more for Performance and 95 or more for Accessibility, Best Practices and SEO. No third-party scripts, fonts or embeds. The page is rendered per request (the app's root layout needs the Content Security Policy nonce), so keep it light. Only the form endpoint and the checks interactions need JavaScript.
- Images: AVIF with WebP fallback, explicit dimensions, lazy-loaded below the fold.

---

## 14. Routing and integration with the existing app

### 14.1 First, inspect
Before writing code, read the current routing and middleware and report to Sam: what `/` does today, how login and the app are routed, and how the middleware decides what is public. Then propose the least invasive approach and wait for his approval of anything that changes the existing root behaviour.

### 14.2 Recommended approach
- Put the page in a `(marketing)` route group with its own layout (no app shell, no top nav from the product, no auth providers). It must not import app-only providers.
- The marketing route and `/api/marketing/lead`, `/privacy`, the sitemap, robots and static assets are added to the public allow-list in the middleware. Nothing else changes.
- **Approved approach (2026-12-02):** the page lives at an internal path in `(marketing)` and `proxy.ts` rewrites `/` to it for signed-out visitors only. Signed-in users reach the app home unchanged. The proxy matcher also skips avif. The page stays dynamic.
- If `/` is currently the signed-in home, don't break it. Preferred v1 solution if only one domain is available: signed-out visitors to `/` see the marketing page and signed-in users are redirected to the app home, using the existing session check. If that is awkward, propose host-based routing (apex and `www` serve marketing; `app.` serves the product) and wait for approval.
- Marketing must have its own CSS entry so the app's dense table styles don't leak into it, while sharing the token file.
- Tests (section 16) must prove the app's protected routes are still protected.

---

## 15. Accessibility

WCAG 2.2 AA throughout.
- Skip-to-content link, landmarks (`header`, `main`, `footer`, `nav`), one H1, logical heading order.
- All text meets contrast (white on #23407A, #C9D3E8 on #23407A and #5B6572 on #F6F7F8 have been checked; verify the rest with axe).
- Visible focus on every interactive element. Touch targets at least 44 px.
- The tile grid and dialog are fully keyboard operable: Tab to a tile, Enter or Space opens, Tab is trapped in the dialog, Escape closes, focus returns.
- Form: every input has a visible label, errors are announced (`aria-live` and `aria-describedby`), required fields are marked in text, not by colour alone.
- Respect `prefers-reduced-motion` everywhere (section 6).
- Smooth scrolling only when reduced motion is not requested.

---

## 16. Tests (Playwright, plus axe)

- Page renders with the correct title, H1 and sections in order; no `[[` placeholders in production mode.
- Tiles: hover applies the scale and border (assert computed style); click opens the dialog; the dialog has the right title and content; Escape closes; focus returns to the tile; Previous and Next cycle; hash deep link opens the right panel; Back closes it.
- Reduced motion: no transform transition.
- Form: required validation, email validation, the Other field appearing and becoming required, honeypot submission stores nothing and returns success, submission under 3 seconds is rejected, rate limit returns 429 on the sixth attempt, success state appears, failure keeps the values.
- Lead storage: one row created with the right fields, `ip_hash` is not the raw IP, `is_free_email` is set correctly.
- pgTAP tests for `marketing.leads` (section 10).
- Middleware tests: marketing routes are public when signed out; every existing protected app route still redirects to login when signed out; the app is unchanged for signed-in users.
- axe: zero serious or critical violations at 390, 768 and 1280 widths.
- Visual regression snapshots at those three widths for each section.
- Lighthouse run against the production build meets section 13.
- Existing unit, integration and database suites still pass.

---

## 17. Build order

1. Inspect and report (14.1). Wait for Sam's go-ahead if the root route changes.
2. Claims register (0.3) and the claims report.
3. Layout, tokens, header, footer, static sections (hero, how it works, does and doesn't, trust).
4. Screenshot script and product frames (section 5a). The earlier plan for a hero image is dropped: the hero is text only.
5. Checks grid and dialog with all interactions and tests.
6. Form, endpoint, lead storage migration, pgTAP tests.
7. Legal page draft, metadata, SEO files, build checks (placeholders, DRAFT marker, publish flag).
8. Accessibility, performance and visual passes. Fix what fails.
9. Report to Sam.

Commit in small steps. Run typecheck, lint, the production build and all test suites before each commit.

---

## 18. Report format
When done, tell Sam: what was built; the claims register summary (any claim not yet true); the exact new environment variable names he must add; the migration to push; the placeholders still to fill; the routing change you made and why; Lighthouse and axe results; and anything you chose not to do.

## 19. Out of scope for v1
Animated or gradient backgrounds, video, a blog, pricing page, case studies, customer logos, a chatbot, cookie banner, analytics, a CMS, multiple languages, Sage content beyond "Sage is next", a dedicated bespoke-services page or section (the single line beside the form is the only mention), pages for modules that don't exist yet, and any product feature work.
