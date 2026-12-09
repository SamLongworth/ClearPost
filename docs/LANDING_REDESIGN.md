# Clearpost landing page redesign: design spec (approved 2026-12-07)

> **Superseded on 2026-12-09.** The landing page is now a minimal sign-up page: no ticker, no animated tiles, no
> navigation. This file is the history of the earlier design; `docs/LANDING_PAGE_SPEC.md` describes the page as it is.
> The earlier page is recoverable from the git tag `landing-before-simplify`.

> Revised on 2026-12-07 after review: the benefit tiles and the seven-tile grid of cropped app fragments are gone.
> The ticker sits under the hero; the features are four tiles with drawn, animated illustrations; How it works is a
> drawn three-step line. `docs/LANDING_PAGE_SPEC.md` (sections 1, 5 and 6) describes the page as it is now; the
> sections below about the benefit tiles and the bento grid are history.

Product-led, minimal, confident. Replaces the current page; `docs/LANDING_PAGE_SPEC.md` is updated to match in the last stage. Decisions are recorded in section 8.

## 1. Foundations

| | Desktop (≥1024) | Tablet (640 to 1023) | Phone (<640) |
|---|---|---|---|
| Grid | 12 columns, 1200 px max content, 24 px gutters, 40 px page margin | 6 columns, 24 px gutters, 32 px margin | 4 columns, 16 px gutters, 20 px margin |
| Between sections | 120 px | 96 px | 72 px |
| Hero headline | 72/76, weight 600, -0.025em | 56/60 | 40/44 |
| Section heading (h2) | 48/54, weight 600, -0.02em | 40/46 | 32/38 |
| Benefit tile headline | 32/38, weight 600 | 28/34 | 26/32 |
| Bento tile headline | 26/32 large tiles, 22/28 small, weight 600 | 22/28 | 22/28 |
| Lead (subline) | 22/32 | 20/30 | 18/28 |
| Body | 17/28 | 17/28 | 16/26 |
| Small and labels | 14/20 (nothing smaller anywhere on the page) | | |

- Colour: page white; tiles and visual panels #FAFBFC; text #14181F, #3A4350, #5B6572; borders and dividers 1px #E2E5E9; hover border #CBD1D8. Ink blue #23407A only for primary buttons, text links, the logo and focus rings (2px, 2px offset). Status colours appear only inside product fragments, as the app draws them.
- Type: Inter 400, 500, 600 (600 for marketing headlines only; the app is unchanged). JetBrains Mono for references and figures, as the app does.
- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 64, 96, 120. Radius 4 everywhere. No shadows, gradients, glow, blur or emoji.
- Sections are separated by space and, where two white sections meet, a 1px divider. No coloured bands.

## 2. Page and layout

1. **Header** (64 px, sticky, white, 1px bottom border): logo; How it works, Features, Security; Log in (text); Request a walkthrough (primary). Phone: logo, Menu (text button, panel), primary button.
2. **Hero**: left-aligned, headline over 10 columns: "Every supplier invoice checked before you pay it." Subline: "Clearpost reads each supplier invoice, runs five checks and holds anything wrong for a named approver." Primary button and "See how it works" link. 64 px below, the **hero visual**: the flagged invoice AFM-0198 detail (document beside the fields, the red bank-details banner, the failed check), full content width on a #FAFBFC panel with 48 px top and side padding, cut by the panel's bottom edge. The app's layout follows the window, not the panel, so the crop differs by width: from 1280 px the whole screen (band, banner, fields and checks side by side, document beside them), cut just below the failed check at 693 px; 1024 to 1279 px the banner and checks beside the document (the band is left out, as its status chip would pass the edge), cut at 487 px; below 1024 the banner and the checks, shown whole (the app puts the document underneath). A caption under the panel says what it shows.
3. **Benefit tiles**: three equal tiles from 1280 px (4 columns each); from 1024 to 1279 px one per row with the fragment beside the text (three across would leave the fragments too narrow to read at 14 px); one per row, fragment under the text, below 1024. White, 1px border, 40 px padding (32 tablet, 24 or 20 phone), headline at the top, one line under it, and the fragment's crop box (on #FAFBFC, with the Sample data label) running to the tile's right and bottom edges. Fragments: (1) the approval record of AFM-0198 with the bank details verified by phone, then its audit trail; (2) the audit trail of BP-20481 with Download CSV and Print view; (3) BP-20481 approved and posted to Xero as a draft bill, then its audit trail. Cut heights are measured per width so they fall in whitespace, the key element (the verification line, the Print view button, the posted line) at least 24 px clear of every cut edge; the fragments do not bleed off the right edge (at a tile's width that would only cut the card's padding, and leave the key element too close to the cut). Below 640 px tile 2 is text only: at a phone's width the app's audit-trail rows overlap, and the first row sits too close under the buttons to keep them 24 px clear of any cut. A test checks that no two pieces of fragment text overlap, at every width. (1) Catch wrong bank details before you pay. (2) A complete record in one click: print or export the audit trail of any invoice. (3) "From upload to Xero, end to end" while `MARKETING_LIVE_INTAKE` is off (true today), "From email to Xero, end to end" when it is on, so the row never has a gap.
4. **Ticker** (section 4).
5. **Bento grid** (`#features`, built 2026-12-07), heading "Everything between the inbox and Xero.", seven tiles; desktop rows [1 audit trail, 7 cols][2 bank flag, 5] / [3 five checks, 5][4 approvers and portal, 7] / [5 email in, 4][6 post to Xero, 4][7 search, 4]; with tile 5 off, 6 and 7 take 6 columns each. Tablet: two columns from 768 px, the 7-column tiles full width and search always full width (its form is too wide for half at 14 px), so with tile 5 off Xero and search take a row each; one column from 640 to 767 and on phones. Each tile: #FFFFFF, 1px border, 40/32/20 px padding, headline (26/32 for the 7- and 5-column tiles from 1024 px, 22/28 otherwise) and one line, then the fragment's crop box running to the tile's right and bottom edges. Fragments (the app's own components, sample data): (1) AuditTrailPanel of BP-20481; (2) the bank banner and the approval record "on hold … confirm by phone" for AFM-0198; (3) ChecksPanel, all five passed; (4) the portal's header band, note and details for MO-5521; (5) ExtractedFieldsPanel for TS-90214; (6) PostingPanel; (7) QueueSearchForm with no query (a query adds a 12 px link that no longer fits a phone; with none the smallest text is 13 px, so it scales by 14/13). Heights are measured per width so cuts fall in whitespace, the key element 24 px clear. On phones tile 1 shows CompactAuditTrail: the same sample entries stacked (when and who on one line, what under it) under the Download CSV and Print view buttons, built only from the app's classes and button styles. It is a marketing-side layout, not the app's (the app's three-column rows overlap at that width), cut after two rows. Text only where no crop fits at 14 px: tile 7 on phones and from 1024 to 1279 px when tile 5 is on (its form needs about 308 px of layout; the only clean cut, the 8 px gap beside the input, is too close to it). Hover: border darkens only. Below the grid, a plain four-item list: two-step verification for every user; uploaders can't approve their own invoices; duplicate detection; PDFs and photos (PNG or JPEG) accepted. Tests run at seven widths with tile 5 off (`npm run test:marketing`) and on (`playwright.marketing-flags.config.ts`, part of the same script).
6. **How it works** (`#how-it-works`): three steps on white, hairline dividers between columns, mono step numbers. Step 1 says upload (PDFs or photos, one or several) until `MARKETING_LIVE_INTAKE` is on, then mentions forwarding emails.
7. **Security** (`#security`): "Built to be audited.", a plain list of facts in two columns from 1024 px, each in the claims register with its database rule and test (`lib/marketing/security.ts`): two-step verification for every user; nothing posts without a named approver; separation of duties; changed bank details held; every action logged; each client's data kept separate; bank details encrypted; then ICO registration and professional indemnity insurance behind their flags. No storage location until the hosted region is confirmed.
8. **Form** (`#walkthrough`): as agreed (work email, accounting system with Other and its text box, optional comment, protections, leads migration). Every "Request a walkthrough" goes here.
9. **Footer**: as now (placeholders stay until Sam supplies them).

Removed (stage 4, 2026-12-07): the checks grid and dialog (`ChecksSection`, `CheckExample`, `lib/marketing/checks.ts`), "does and doesn't", the trust strip, See it, the feature cards, `ProductFrame` and `lib/marketing/product.ts`, the screenshot script (`screens/marketing-screenshots.spec.ts`, `npm run marketing:screens`) and its PNGs in `public/marketing/product`, their tests, and the CSS only they used. `screens/html-snapshot.spec.ts` stays: it is the before-and-after proof for refactors of app screens.

## 3. Product fragments (no screenshots)

- **What renders**: the app's own presentational components with fixture data, as server components (no client JavaScript added). Where a piece now lives inline in a page (the invoice header band, banner, extracted fields, checks list, audit trail with Download CSV and Print view, document pane, portal summary), it is extracted into a component that takes props, and the page uses it with identical output. Proof: the existing e2e suite plus a test comparing the page's HTML before and after. No other app change.
- **Wrapper** `ProductFragment` (`components/marketing/fragments`): a list of views, each for named window widths (phone, tablet, desktop, wide), with the content to render, a layout `width` (or the box's own), a `scale` and an optional visible `height`. The app's Tailwind breakpoints follow the window, so each width range gets the composition that reads well there.
- **Isolation**: fixtures only (`lib/marketing/fixtures.ts`, the seeded sample organisation's figures, passed through the app's own view functions). No auth, database, network or server actions: fragments are rendered with `inert` and `aria-hidden="true"`, links are plain anchors (`plainLinks`, so Next never prefetches them), and the document pane shows a fixture invoice drawn in HTML, not an iframe. The marketing stylesheet's element rules stop at `.mk-frag`, so the components look exactly as in the app. Client components are avoided; budget: the page's JavaScript grows by no more than 20 kB gzipped.
- **Legibility**: text in a fragment is never smaller than 14 px as displayed. Each fragment's scale is at least 14 divided by the smallest text size inside its crop (the app uses 12 and 13 px in places), and never below 1. Scaling uses CSS `zoom` on live text (re-laid out, not a bitmap), so it stays sharp at any density.
- **Honesty**: every fragment shows a "Sample data" label (the app's own chip where the crop includes the top bar, otherwise a 14 px label in the tile's top corner). Each tile has a visible text description of what the fragment shows, so screen readers lose nothing.

### Cropping rules
1. Bleed only off the tile's outer edges (bottom, right, or both), never off the top or left.
2. Never cut through a status chip, a figure, a button label, or the first words of a line; cut through whitespace, a table row boundary or a long paragraph's end.
3. The fragment's key element (named per tile, for example the "Failed" chip) sits fully inside the tile with at least 24 px clear of any cut edge.
4. On a phone, if the desktop crop would cut the key element, the tile uses a tighter crop at scale 1 or more instead of shrinking.
5. Fixed tile heights and fixed crop boxes: no layout shift, nothing loads late.

## 4. Ticker

- A single-line strip directly under the benefit tiles, 56 px tall, white, 1px borders top and bottom, 17 px #3A4350 text, items separated by a 4 px #CBD1D8 square.
- Moves right to left at about 30 px a second, looping without a visible join (the list is rendered twice; the copy is `aria-hidden`).
- Pauses on hover and on keyboard focus inside it. A visible pause control at the right end (a 44 px button, "Pause" / "Play", `aria-pressed`).
- Static for `prefers-reduced-motion: reduce` and without JavaScript (`@media (scripting: none)`): the items wrap onto as many lines as needed, no movement, no control. Otherwise it is one clipped line from the first paint, so nothing below shifts when motion starts after hydration.
- The control's visible text switches between Pause and Play (rather than a fixed label with `aria-pressed`), so its state is plain to everyone.
- Items (only built claims from `docs/landing-claims.md`, `lib/marketing/ticker.ts`): two-step verification for every user; nothing posts without a named approver; append-only audit log, to the second; approval enforced in the database as well as on screen; uploaders can't approve their own invoices; five checks on every invoice; each client's data kept separate; bank details stored encrypted. Flagged: "ICO registered" (`MARKETING_ICO_REGISTERED`) and "Professional indemnity insurance" (`MARKETING_PI_INSURANCE`).

## 5. Flags and build checks

- `MARKETING_LIVE_INTAKE`: shows benefit tile 3 and bento tile 5 (email in). Off until Week 4 stage C (live email intake) is done.
- `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE`: each ticker item shows only when its flag is `true`.
- The build check (built in stage 5, decision 2026-12-07): only when `CLEARPOST_ENV=production`, a build (and a server start) fails if any double-bracket placeholder is left in the marketing source, the privacy policy is still a draft (`PRIVACY_DRAFT`), `MARKETING_LEAD_SECRET` is missing or short, `NEXT_PUBLIC_SITE_URL` is not an https address, or any of `MARKETING_PUBLISHED` and the three flags is unset (each must be `true` or `false`). On staging it passes, and every marketing page shows a "Staging, draft content" notice listing what is still to do; staging is never indexed. Details: `docs/LANDING_PAGE_SPEC.md` section 9.

## 6. Quality bar

No layout shift (CLS < 0.01), Lighthouse performance ≥ 90 and accessibility, best practices and SEO ≥ 95 on mobile, axe clean, keyboard order matches the visual order, 4.5:1 contrast for all text, visible focus. Each stage ships with tests and screenshots at 1280, 768 and 390 px.

## 7. Build stages

1. Foundations, header, hero with its visual, the fragment wrapper and the component extractions. 2. Benefit tiles and ticker. 3. Bento grid and the list. 4. How it works, security, form, footer, removals. 5. Flags and the build check, spec update, full test, Lighthouse and axe pass.

## 8. Decisions (Sam, 2026-12-07)

1. **Extraction**: approved, as its own revertable commit. The components are presentational; permission checks, data reads and decisions stay in the pages. Proved by the before-and-after HTML comparison (`screens/html-snapshot.spec.ts`) and the end-to-end suite.
2. **Weight 600** for marketing headlines only.
3. **Claims register**: each ticker and security claim has its database rule and test (`docs/landing-claims.md`, "Ticker and security claims"). "Stored in the UK" stays off until the hosted region is confirmed.
4. **Removals** (screenshot script and PNGs, See it, feature cards, leftover hero or animation code) happen in the last stage.
5. **Copy**: the draft subline; features heading "Everything between the inbox and Xero."
6. **Benefit tile 3** reads "From upload to Xero, end to end" until `MARKETING_LIVE_INTAKE` is on, then the email wording. The bento grid reflows when tile 5 is off.
