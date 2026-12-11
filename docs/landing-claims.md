# Landing page claims register

> The register for the page as it is now (2026-12-11, third revision) is the first section below. The sections after it were written for
> the earlier pages and stay as the record.

Spec: `docs/LANDING_PAGE_SPEC.md` section 0.3. One row per factual claim in the spec's copy, the feature behind it, and
its status as of 2026-12-02. Status: **built** (in code and tested), **partly** (some of the claim is true),
**not built** (not true today), **verify** (code suggests yes, but it needs a live check or a decision).
Nothing here changes copy; gaps are reported, not hidden.

## The page as revised on 2026-12-11, third revision: centred hero, check list, bold key phrases

No claim changed. The feature rows' words (F1 to F12 below) are unchanged; only some phrases are set in bold. The hero
copy was reworded by the owner, with the same claims:

| # | Sentence | In the app today? | Verified by | Status |
| --- | --- | --- | --- | --- |
| H1 | "Supplier invoices, collected, checked and approved before they reach Xero." (headline) | Yes: collected (email intake and upload, F1), checked (the five checks, F6), approved before Xero (F10) | As F1, F6 and F10 | built |
| H2 | "It reads invoices from your mailbox, flags changed bank details and holds each one for approval. Nothing posts to Xero until it is approved." (sub-headline) | Yes: as R2 to R4 in the first 2026-12-11 section (only a comma removed) | as there | built |
| H3 | Product image: AFM-0198's check list, four passed and the bank check failed, caption "Sample invoice AFM-0198, held by the bank check." | Yes: the app's own `ChecksPanel` with the seeded sample's checks; the app has no two-column on-file versus invoice view | As F6 and F7; `tests/marketing/fragment.spec.ts` | built |

The sections below (from "The page as revised on 2026-12-11 (second revision)") still hold for the feature rows (F1
to F12), the Xero line, the buttons and the security line. F13 (the banner caption) is replaced by H3.

## The page as revised on 2026-12-11 (second revision): text-only feature rows

This section is the register for the page as it is now and wins over every older section below. The hero copy, form,
Xero line, buttons, security line and footer are unchanged from the first 2026-12-11 revision (rows R1 to R4 and R10 to
R14 there still apply). The product image is now only the app's flagged banner, and the feature rows are text only.

**Changed from the owner's wording, because it was not exactly true:**

| Row | Owner's wording | What the page says | Why |
| --- | --- | --- | --- |
| 1 | "so nobody has to key anything in" | "so nobody has to type them in. Anything it could not read clearly is marked for a person to check." | A reading can be unsure or fail; then a person checks or enters the figures (needs review, "Some fields were hard to read"). |
| 1 | "Duplicates and documents that aren't invoices are set aside." | "A repeat of an earlier invoice is flagged, and an emailed document that isn't an invoice, such as a statement, is set aside." | Duplicates are not set aside: the same file is flagged and not read again, and a matching number, or amount and date, fails the duplicate check and flags the invoice. Only EMAILED non-invoices are set aside (kept 30 days, restorable by an admin); an uploaded one goes to review. |
| 2 | "before it reaches anyone" | "before it can be approved" | The invoice appears in the review queue as it is read; the checks finish before it can be approved, not before anyone can see it. |
| 2 | four checks listed | five: adds "are the date, VAT rate and currency plausible" | The list read as complete; there are five checks. |
| 2 | "If the bank details have changed" | "If the bank details differ from the supplier's record" | The check compares with the account on file, not with a history of changes. |
| 3 | "Each invoice goes to an approver inside the portal, and Clearpost suggests who that should be." | "Each invoice is approved by a named person: an approver in Clearpost, or a budget holder you send it to in the portal." | Nothing suggests an approver. AP approvers approve in the app; only budget holders use the portal, when AP staff send an invoice to them. |

**Hero graphic.** The app has no bank-detail comparison view: stored accounts are keyed hashes, so the app never shows
"on file" beside "on this invoice". As the brief allowed, the graphic is the app's red "Bank details differ" banner
alone (`InvoiceBanner`, live, magnified so its 13 px text reads at 16 px).

| # | Sentence | In the app today? | Verified by | Status |
| --- | --- | --- | --- | --- |
| F1 | "Supplier invoices arrive in one place." | Yes: emailed and uploaded invoices land in one review queue | `lib/inbound/*`, upload route; `tests/unit/inbound.test.ts`, `tests/unit/intake.test.ts`, `e2e/emailIntake.spec.ts`, `e2e/upload.spec.ts` | built |
| F2 | "Clearpost reads each one and pulls out the supplier, invoice number, dates, amounts and bank details, so nobody has to type them in." | Yes: the extraction schema reads supplier, number, invoice and due dates, net, VAT, gross, lines and bank details (sort code, account number, IBAN) | `lib/ai/schema.ts`; `tests/unit/aiExtract.test.ts`, `tests/unit/aiCore.test.ts` | built |
| F3 | "Anything it could not read clearly is marked for a person to check." | Yes: low confidence or reading problems make the sanity check warn, so the invoice needs review | `lib/checks/engine.ts` (`PROBLEM_REASONS`); `tests/unit/checks.test.ts`, `tests/unit/aiExtract.test.ts` | built |
| F4 | "A repeat of an earlier invoice is flagged" | Yes: the same file is flagged at intake and not read again; the same supplier and number, or the same supplier, gross and an invoice date within 3 days, fails the duplicate check | `modules/ap/pipeline/intake.ts`, `findDuplicate`; `tests/unit/intake.test.ts`, `tests/unit/checks.test.ts` | built |
| F5 | "and an emailed document that isn't an invoice, such as a statement, is set aside." | Yes: an emailed statement or other document is dropped from the queue after reading and kept 30 days, restorable by an admin (migration 0052) | `modules/ap/pipeline/extract.ts` (`discardNotInvoice`); `tests/unit/inbound.test.ts`, `tests/integration/inbound.int.test.ts`, `350_dropped_documents.test.sql`, `e2e/emailIntake.spec.ts` | built |
| F6 | "Every invoice goes through the same checks before it can be approved: is it a duplicate, does the supplier match Xero, does net plus VAT equal gross, do the bank details match the supplier's record, and are the date, VAT rate and currency plausible." | Yes: the five checks; approval is possible only from the statuses the checks set | `lib/checks/engine.ts`; status guard (migration 0024), `approve_invoice()`; `tests/unit/checks.test.ts`, `130_status_bypass.test.sql`, `140_approval.test.sql` | built |
| F7 | "If the bank details differ from the supplier's record, the invoice is held and you're told to confirm with the supplier by phone, using a number you already hold." | Yes: the bank check fails, the invoice is flagged with that sentence, and it cannot be approved until an admin verifies the details | Bank comparison: see the first 2026-12-11 section; `approval_blocker()`; `tests/unit/checks.test.ts`, `tests/unit/bankHoldApproveButton.test.ts`, `160_bank_verification.test.sql`, `e2e/bank.spec.ts` | built |
| F8 | "Each invoice is approved by a named person: an approver in Clearpost, or a budget holder you send it to in the portal." | Yes: approval is recorded against the person; AP staff can send an invoice to a department budget holder, who decides in the portal | `invoice_approvals`; `140_approval.test.sql`, `180_department_approval.test.sql`, `e2e/portal.spec.ts` | built |
| F9 | "They approve or reject it with the invoice and its checks in front of them." | Yes: the invoice page shows the document and checks with Approve and Reject; the portal shows the document, checks and the decision | `modules/ap/components/DecisionPanel.tsx`, `modules/portal/components/PortalInvoice.tsx` (`PortalChecks`, `PortalDecision`); `e2e/portal.spec.ts` | built |
| F10 | "Nothing goes to Xero until it is approved, and then it is created as a draft bill." | Yes: posting starts only from approved; the bill is created in Xero as a draft. Posting to a client's real Xero is switched on per client by the operator | `150_posting.test.sql`, `tests/unit/xeroPosting.test.ts` | built (live posting per client) |
| F11 | "Every action, from the invoice arriving to the approval, is written to an audit trail that can't be edited." | Yes: append-only invoice events from arrival onwards, with who and when | `invoice_events_immutable` trigger; `040_invoice_events.test.sql` | built |
| F12 | "Export it as a file when your accountant or auditor asks." | Yes: CSV download and a print view of each invoice's trail | `tests/unit/auditExport.test.ts`, `230_audit_export_event.test.sql` | built |
| F13 | Caption: "Sample invoice AFM-0198, held by the bank check." | Yes: the seeded sample invoice, flagged by the bank check | As F7; `tests/marketing/fragment.spec.ts` | built |

---

## The revised page (2026-12-11, first revision): hero, form and feature rows with images


The page as it is now: a plain headline, the form beside the product image, three feature rows with captured app
screens, the Xero line with a second button, the security line and the footer (`docs/LANDING_PAGE_SPEC.md`). This
section is the register for it and wins over every older section below. Each row says what the sentence claims,
whether the app does it today, and what proves it (a database rule and a test), or "business commitment, not
system-verified" with the owner.

**What the bank-detail check compares against.** Not payment history: Clearpost does not see payments. The invoice's
bank details are reduced to a keyed hash (`lib/crypto/bank.ts`) and compared with the supplier's accounts on file
(`lib/checks/bankRanking.ts`, `accountsOnFile`): if an admin has verified an account for the supplier (by phone on a
known number, in person or another way, with two-step verification), only verified accounts count; otherwise the
account synced from the supplier's contact in Xero counts. Superseded accounts and accounts hashed under an older key
never count. A match passes; no match fails and flags the invoice ("Bank details differ"), and it cannot be approved
until an admin verifies the details (`approval_blocker()`, migration 0025; `verify_bank_details()`, migration 0027). A
match with details that changed in Xero in the last 7 days warns instead of passing. A new supplier or one with
nothing on file warns ("New bank details"). Tests: `tests/unit/checks.test.ts` ("passes only when the details match
an account on file", "fails when the supplier has accounts on file and none matches"), `tests/unit/bankRanking.test.ts`
(verified outranks Xero; a mismatch with Xero's details flags), `supabase/tests/database/160_bank_verification.test.sql`,
`140_approval.test.sql`, `tests/unit/bankHoldApproveButton.test.ts`. So the requested wording "compared with what
you've paid before" is not what the app does, and the page says "compared with the supplier's account on file".

**Left out because the app does not do it.** Feature row 3, "Approved by the right person" ("Clearpost suggests who
should approve each invoice..."): nothing in the app suggests an approver. An admin or approver assigns one by hand
(`assigned_approver_id`, migration 0025), or AP staff send an invoice to a department budget holder (migrations 0029,
0030). For the same reason the requested sub-headline clause "suggests who should approve each one" was replaced by
"holds each one for approval". The requested texts, to restore when approver suggestion is built and tested: row 3, "Approved by the right
person: Clearpost suggests who should approve each invoice. They approve inside the portal, and nothing posts to Xero
until they do, and then only as a draft."; sub-headline, "It reads invoices from your mailbox, flags changed bank
details, and suggests who should approve each one. Nothing posts to Xero until they do."

| # | Sentence (where) | In the app today? | Verified by, or commitment | Status |
| --- | --- | --- | --- | --- |
| R1 | "Clearpost collects, checks and routes supplier invoices for approval before they reach Xero." (headline) | Collects: email intake and upload. Checks: five checks on every invoice. Routes for approval: an invoice is assigned to an approver or sent to a budget holder by a person, and must be approved before posting | Collects: R4. Checks: `lib/checks/engine.ts`, migration 0024 status guard, `130_status_bypass.test.sql`, `tests/unit/checks.test.ts`. Routing: `140_approval.test.sql`, `180_department_approval.test.sql`, `e2e/portal.spec.ts` | built ("routes" means a person sends it; nothing chooses the approver) |
| R2 | "It reads invoices from your mailbox" (sub-headline) | Yes, by forwarding: each client has a Clearpost address, and invoices forwarded or sent to it (a rule in the mailbox, Gmail forwarding with its confirmation code, or Microsoft 365) are read. Live since the first end-to-end test, 9 December 2026 | `lib/inbound/*`; `tests/unit/inbound.test.ts`, `tests/unit/inboundForwarded.test.ts`, `tests/integration/inbound.int.test.ts`, `250_inbound_intake.test.sql`, `e2e/emailIntake.spec.ts`; `docs/inbound-email.md` | built (by forwarding; Clearpost does not sign in to the mailbox) |
| R3 | "flags changed bank details" (sub-headline) | Yes: see the comparison above | as above | built |
| R4 | "and holds each one for approval. Nothing posts to Xero until it is approved." (sub-headline) | Yes: posting starts only from the approved status, recorded against a named person | `approve_invoice()` and the status guard; `140_approval.test.sql`, `130_status_bypass.test.sql`, `150_posting.test.sql` | built |
| R5 | Product image beside the form: AFM-0198, "held because the bank details on it differ from the account on file" (caption) | Yes: the app's own banner and checks components with the seeded sample data, labelled "Sample data" | Same as R3; `tests/marketing/fragment.spec.ts` | built |
| R6 | "Collected from your mailbox: Supplier invoices arrive in one place and are read for you, so nobody keys them in." (feature row 1) | Yes: emailed and uploaded invoices land in one review queue; supplier, number, dates and amounts are read from the document; a person reviews, and corrects only if needed | R2; extraction: `docs/extraction.md`, `tests/unit/aiExtract.test.ts`, `tests/unit/intake.test.ts` | built ("nobody keys them in": fields are read, not typed; a person may correct one) |
| R7 | "Checked before you pay: Bank details are compared with the supplier's account on file, and a change is flagged for review." (feature row 2) | Yes | The comparison above | built |
| R8 | "A record of every step: Every action is logged in an audit trail you can export." (feature row 3) | Yes: append-only events with who and when; CSV download and a print view on every invoice | `invoice_events_immutable` trigger; `040_invoice_events.test.sql`, `230_audit_export_event.test.sql`; `tests/unit/auditExport.test.ts` | built (an older note: confirm every coding edit is an event before relying on "every") |
| R9 | Feature images: the app's header band, extracted fields, checks and audit trail, with sample data | Yes: captured from the app's own components with the seeded sample organisation's data (invented suppliers and the seed's invented users, Rachel Haynes and Priya Nair), labelled "Sample data" | `components/marketing/features/shots.tsx`, `npm run capture:marketing`; `tests/marketing/landing.spec.ts` | built |
| R10 | "Connected to your Xero within 48 hours of you saying yes." (after the rows) | The Xero connection is built; the 48 hours is a service promise | Xero OAuth, `docs/xero.md`. The time: **business commitment, not system-verified. Owner: Sam** | commitment |
| R11 | "Book my 20-minute walkthrough" (both buttons) | No booking system: Sam arranges the call | **Business commitment, not system-verified. Owner: Sam** | commitment |
| R12 | "We'll reply within 24 hours." and "If you give a phone number, we'll call you to book in." (form) | Nothing in the system reminds anyone | **Business commitment, not system-verified. Owner: Sam** | commitment |
| R13 | The form's privacy note, the security line, the company details, the Xero statement, the ICO and insurance statements (flagged) | Unchanged | Rows 13 to 21 of the 2026-12-09 section below | unchanged |
| R14 | Search-result description (`lib/marketing/site.ts`): "Clearpost collects supplier invoices from your mailbox, checks each one and sends it to an approver before it reaches Xero." | As R2, R1 and R4 | as above | built (by forwarding) |

Removed from the page with this revision: the three bullets above the form, and How it works (including "Clearpost
suggests an approver", which was never true).

---

## The simplified page (2026-12-09), superseded


The landing page is now one sign-up page (`docs/LANDING_PAGE_SPEC.md`). The site is not live, so every claim below is
written on the page as a fact, with no fallback wording. This section is the register for that page; where an older
section further down conflicts with it, this one wins. Every row says whether the feature exists in the app today
and what backs it: a database rule and its test, or "business commitment, not system-verified" with the owner.

**Read this before you set `MARKETING_CLAIMS_VERIFIED=true`. Two claims are not true as worded today:**

1. **"Collects supplier invoices from your mailbox" is not built.** What is built (stage C, commit 2311ada) is
   forwarding: each client gets a Clearpost address (`invoices-<token>@<inbound domain>`) and invoices emailed or
   forwarded to it go through the normal reading, checks and approval. It is tested with fixture payloads only; Postmark
   is not set up and nothing has been received from a real mailbox; migration 0039 must be applied. There is no
   connection to the client's own mailbox (no Gmail or Microsoft 365 sign-in, no IMAP), so Clearpost does not "collect
   from your mailbox" by itself: the client, or a rule in their mail system, forwards. Appears in the sub-headline,
   bullet 1 and How it works step 1.
2. **"Suggests who should approve it" and "suggests the right approver" are not built.** The app lets an admin or an
   approver assign a named approver by hand (`assigned_approver_id`, migration 0025), and lets AP staff send an invoice
   to a department budget holder, who sees it in the portal (migrations 0029 and 0030). Nothing in the app chooses or
   suggests an approver. "Sends it to them inside the portal" is built but is a manual "send for approval", not
   automatic. Appears in the sub-headline, bullet 2 and How it works step 3.

Everything else is built. Three more things to know: the Xero draft bill is built but stays off until live posting is
switched on (older decision 2); the two 24-hour and 48-hour promises are yours to keep, and nothing in the system
reminds you of either (the lead alert below is off and cannot send yet, so a new request is seen only by opening the
`marketing.leads` table); and the page's description for search results repeats claim 1.

| # | Claim (where it is on the page) | In the app today? | Verified by (database rule and test), or commitment | Status |
| --- | --- | --- | --- | --- |
| 1 | "Stop typing in supplier invoices" (headline) | Yes: each invoice is read for supplier, dates, lines and totals; a person checks and corrects, rather than typing | Extraction pipeline, `docs/extraction.md`; `tests/unit/aiExtract.test.ts`, `tests/unit/intake.test.ts` | built |
| 2 | "Catch changed bank details before you pay" (headline, bullet 1) | Yes: the bank check compares with details held for the supplier; a difference flags the invoice and it cannot be approved until an admin (two-step verified) confirms with the supplier | `approval_blocker()` and `verify_bank_details()` (migrations 0025, 0027); `160_bank_verification.test.sql`, `140_approval.test.sql`; `tests/unit/checks.test.ts`, `tests/unit/bankHoldApproveButton.test.ts` | built |
| 3 | "Checks each one" / "every one is checked" (sub-headline, bullet 1, step 2) | Yes: five checks on every invoice | `lib/checks/engine.ts`; status guard, migration 0024; `130_status_bypass.test.sql`; `tests/unit/checks.test.ts` | built |
| 4 | "Collects supplier invoices from your mailbox" / "Invoices are collected from your mailbox" / "Invoices arrive from your mailbox" (sub-headline, bullet 1, step 1) | **No, not as worded.** Forwarding to a per-client Clearpost address is built; no connection to the client's mailbox | Forwarding: `tests/unit/inbound.test.ts`, `tests/integration/inbound.int.test.ts`, `250_inbound_intake.test.sql` (fixture payloads only; Postmark not live; migration 0039 to apply) | **not built as worded** (forwarding built, not live) |
| 5 | "Suggests who should approve it" / "suggests the right approver" / "suggests an approver" (sub-headline, bullet 2, step 3) | **No.** Approvers are assigned by hand; nothing suggests one | none | **not built** |
| 6 | "Sends it to them inside the portal" (bullet 2) | Partly: AP staff send an invoice to a department budget holder, who approves in the portal; it is a manual step, not automatic | `180_department_approval.test.sql`, `190_department_admin.test.sql`; `e2e/portal.spec.ts`, `e2e/departmentAdmin.spec.ts` | partly |
| 7 | "Nothing reaches Xero until they approve it" / "Nothing posts to Xero without approval" (sub-headline, bullet 3, step 3) | Yes: posting starts only from the approved status, and approval is recorded against a named person | Status changes only through the database's functions; `130_status_bypass.test.sql`, `140_approval.test.sql`, `150_posting.test.sql` | built |
| 8 | "Every step is in a full audit record" (bullet 3) | Yes: an append-only log of who did what and when, exportable and printable | `invoice_events_immutable` trigger; `040_invoice_events.test.sql`, `230_audit_export_event.test.sql`; `tests/unit/auditExport.test.ts` | built (the older note stands: confirm every edit to coding is audited before relying on "full") |
| 9 | "Then it goes to Xero as a draft" (step 3) | Yes, but off until live posting is switched on | `lib/xero/posting.ts`; `150_posting.test.sql`; older decision 2 | partly (built, switch off) |
| 10 | "Connected to your Xero within 48 hours of you saying yes" (How it works) | The Xero connection is built (the client approves access with Xero); the 48 hours is a service promise | Xero OAuth, `docs/xero.md`. The time: **business commitment, not system-verified. Owner: Sam** | commitment |
| 11 | "Book my 20-minute walkthrough" (the button) | There is no booking system: Sam arranges a call after the request | **Business commitment, not system-verified. Owner: Sam** | commitment |
| 12 | "We'll reply within 24 hours" (under the button, and in the confirmation) | No system reminds anyone; the lead alert is built but off and cannot send | **Business commitment, not system-verified. Owner: Sam** (earlier wording was "one working day"; this is stricter) | commitment |
| 13 | "We use your email and anything you tell us only to respond to this request, and we don't use cookies or analytics on this page" (form note) | The page sets no cookies and has no analytics | Cookies: `tests/marketing/form.spec.ts` ("no cookies are set"). Use of the data: **business commitment, `docs/leads.md`. Owner: Sam** | built (cookies); commitment (use) |
| 14 | "Two-step verification for every user" (security line) | Yes | See "Ticker and security claims" below: restrictive policies using `is_aal2()`; `070_mfa.test.sql`, `180_department_approval.test.sql` | built |
| 15 | "Each client's data kept separate" (security line) | Yes | Row-level security on every table; `010_rls_enabled.test.sql`, `020_tenant_isolation.test.sql` | built |
| 16 | "An append-only audit log of every action" (security line) | Yes (see 8 for the "every" caveat) | `invoice_events_immutable`; `040_invoice_events.test.sql` | built |
| 17 | (removed 2026-12-09) The sample invoice image and its caption are no longer on the page | n/a | n/a | removed |
| 17a | "If you give a phone number, we'll call you to book in" (form hint) | No system rings anyone: a call is arranged by hand when a number is given | **Business commitment, not system-verified. Owner: Sam** | commitment |
| 18 | "Registered with the Information Commissioner's Office" and the ICO number (security line, footer) | A fact about the company | Not on the page unless `MARKETING_ICO_REGISTERED` is true | behind a flag |
| 19 | "Professional indemnity insurance held" (security line) | A fact about the company | Not on the page unless `MARKETING_PI_INSURANCE` is true | behind a flag |
| 20 | Company name, number, registered office, contact email (footer) | Placeholders in `lib/marketing/site.ts` | Production refuses to build while any `[[...]]` remains | Sam to supply |
| 21 | "Xero is a trademark of Xero Limited. Clearpost is not affiliated with or endorsed by Xero." (footer) | A statement of fact | none needed | built |
| 22 | Search-result description: "Clearpost collects supplier invoices from your mailbox, checks each one and sends it to an approver before it reaches Xero." (`lib/marketing/site.ts`) | Same as 4, 3 and 7; shown only when published | as above | **not built as worded** (claim 4) |

### What is off the page, and its switch

| Item | Switch | State |
| --- | --- | --- |
| A first client's quote | `MARKETING_PROOF_QUOTE_ENABLED` (default off); text in `PROOF_QUOTE` | nothing written, so nothing can show; no quote, name or company has been invented |
| A guarantee line | `MARKETING_GUARANTEE_ENABLED` (default off); text in `GUARANTEE_TEXT` | no guarantee text written |
| "Stored in the UK" | none | off the page until the hosted region is confirmed (older decision 9) |
| Alert to the owner on each request | `LEAD_ALERT_ENABLED` (default off) | inactive: no email transport exists |
| Launch gate | `MARKETING_CLAIMS_VERIFIED` | production refuses to build unless it is "true"; set it only when rows 4 and 5 are true or their wording has been changed |

Claims removed from the page since the earlier design (and no longer on it): the ticker's eight facts, the four
feature tiles, "five checks" as a number, "PDFs and photos", "search every invoice", "duplicate detection", the
separation-of-duties and encryption statements, and "invoices are read by a sub-processor" (still in the privacy
policy). Their rows below stay as the record.

---

## Decisions (2026-12-02) on the gaps found

| # | Claim | Decision |
| --- | --- | --- |
| 1 | Email forwarding | Kept. `MARKETING_PUBLISHED=true` is blocked until Week 4 stage C (live email intake) is complete. |
| 2 | Draft bill in Xero with the PDF | Kept. Built; off until posting is enabled and the live switch is set. |
| 3 | Supplier match | Copy changed: common variations (Ltd, Limited, capitals, punctuation); similar names marked for review. Example is now "Pennine Print & Packaging Limited" matched to "Pennine Print & Packaging Ltd". |
| 4 | Totals | Copy changed: differences beyond normal rounding are flagged and shown on the invoice. |
| 5 | Duplicates | Copy changed: flagged for review, with the earlier invoice identified. |
| 6 | Approve disabled during a bank hold | Proven by a test: see "Bank hold test" below. |
| 7 | Reply within one working day | Kept by the owner. |
| 8 | Named approver | Verify: check the assigned-approver field has shipped. |
| 9 | Stored in the UK | Kept as written (London database and files, sub-processor note beside it). Confirm the hosted region. |
| 10 | Sage is next | Kept. |

## Full register

| Section | Claim | Backed by | Status |
| --- | --- | --- | --- |
| 4 | Works with Xero today | Xero OAuth, sync, posting (`docs/xero.md`) | partly (see #2) |
| 4 | Reads each invoice | Extraction pipeline, `docs/extraction.md` | built |
| 4 | Checks against your records | Checks engine, `docs/checks.md` | built |
| 4, 7 | Queued for a named approver, nothing posts until they say so | Approval flow, migration 0025; `invoice_approvals` | built (named approver: see #8) |
| 5 | Upload files | Upload route | built |
| 5 | PDFs and photos both work | Accepted types: PDF, PNG, JPEG (`lib/intake/limits.ts`). HEIC not accepted. | built (say "photos" only meaning JPEG or PNG) |
| 5 | Forward emails to your address | `lib/inbound/*`, `/api/intake/postmark` | partly (see #1) |
| 5 | Reads supplier, dates, lines, totals | Extraction schema | built |
| 5 | Suggests nominal code from your own history | Coding: supplier history first, then rules, then AI (`docs/checks.md`) | built (AI is the fallback, so "from your own history" is true first, not always) |
| 5 | Runs five checks | Duplicate, supplier, totals, bank, sanity | built |
| 5 | A named approver reviews flagged items and signs off | Review queue and approvals | built |
| 5, 7 | Draft bill in Xero with PDF attached | `lib/xero/posting.ts`, `modules/ap/pipeline/post.ts` | partly (see #2) |
| 6.4 #1 | Same file is flagged before anyone reads it again | File hash at intake (`lib/intake/hash.ts`, `decide.ts`), result fail | built |
| 6.4 #1 | Flagged for review with the earlier invoice identified | `duplicateOf` is recorded for file duplicates; the screen display is checked when the page is built | verify |
| 6.4 #1 | Compared with everything seen for that supplier | `findDuplicate` over earlier invoices of the tenant | built |
| 6.4 #2 | Matched against your Xero contacts | `lib/checks/supplierMatch.ts` | built |
| 6.4 #2 | Common variations such as Ltd and Limited, capitals, punctuation | `normaliseName` | built |
| 6.4 #2 | A similar name is marked for review | Fuzzy match is a warning (0.85 minimum), never a match | built |
| 6.4 #2 | New supplier marked for review, not guessed | Warning on no match | built |
| 6.4 #3 | Net + VAT = gross and lines add up to net | Totals check | built |
| 6.4 #3 | Differences beyond normal rounding flagged and shown | 1p tolerance, line VAT half a penny per line | built |
| 6.4 #4 | Bank details compared with those paid before | `supplier_bank_accounts`, bank check | built |
| 6.4 #4 | Change flags the invoice and holds approval until confirmed with supplier | Fail when accounts on file and none match; a flagged invoice can never be approved; `verify_bank_details()` (admin with two-step verification) records who confirmed | built |
| 6.4 #4 | "Approve is disabled until a named person confirms" | Enforced by status and database; whether the button is visibly disabled needs a UI look | verify |
| 6.4 #4 | Bank details stored encrypted | `lib/crypto/bank.ts` | built |
| 6.4 #5 | Date a year out, unexpected currency, unusual document type | Sanity check (31 days ahead fails, older than 12 months warns, non-GBP warns, credit note or statement goes to review) | built |
| 6.4 #5 | Example date 28 Nov 2027 flagged "more than 31 days ahead" | Matches the rule | built |
| 6.4 #5 | Amounts tested against supplier's normal range | Not claimed in copy | n/a, correctly omitted |
| 7 | Keeps a full log of who did what, when | `invoice_events`, append-only trigger | built |
| 7 | Every edit is recorded | Audit events; statuses and decisions set by the system | built (confirm field edits to coding are all audited) |
| 7 | Doesn't pay suppliers or touch the bank | No payment code in the product | built |
| 7 | Doesn't guess when unsure, flags for review | Warnings go to `needs_review` | built |
| 7 | Doesn't replace Xero | Drafts only | built |
| 8 | Approval enforced in the database as well as on screen | Triggers in migration 0025 (statuses, approval records immutable) | built |
| 8 | Append-only log, to the second | `invoice_events_immutable`, `ai_calls` append-only | built |
| 8 | Two-step verification for every user (admins, approvers, viewers and budget holders) | Database: see "Ticker and security claims" below; app: `requiresSecondFactor()` is true for every role (`lib/auth/roles.ts`) | built |
| 8 | Each client's data kept separate | Tenant RLS | built |
| 8 | Stored in the UK | Supabase London | partly (#9) |
| 8 | Invoices read by a sub-processor | Anthropic API | built |
| 13 | Page sets no cookies | The landing route must set none; the root layout and proxy refresh the Supabase session cookie only for signed-in users, to be tested | verify when built |
| 11 | Not affiliated with Xero | Statement of fact | built |
| 9 | Form: reply within one working day; email and comment used only to respond; no cookies or analytics on the page | Sam's commitment; `docs/leads.md` (storage, access and retention); browser test checks the page sets no cookie | Sam to confirm he can honour it |
| 12 | Privacy policy sub-processors: Supabase, Vercel, Anthropic, Postmark | `docs/compliance.md` section 2 | built (Postmark only once live; Sentry, EU DSN, also processes scrubbed errors and should be listed) |

## Ticker and security claims (redesign, 2026-12-07)

Each fact the redesigned page states in its ticker or security section, with the rule that makes it true in the
database (not only in the app's TypeScript) and the test that proves it. A fact without a database rule and a test
does not go on the page.

| Claim | Database rule | Test | Status |
| --- | --- | --- | --- |
| Two-step verification for every user | Restrictive `select` policies `*_select_requires_mfa` using `is_aal2()` on every tenant-data table, for every role (migration 0025); every write policy has a restrictive `is_aal2()` partner (migration 0009 and later); budget holders: `portal_requests()` and `portal_invoice()` refuse without aal2 (migration 0030) | `070_mfa.test.sql` (the gate that every write policy has an aal2 partner; aal1 admin, approver and viewer read no invoices and cannot write); `180_department_approval.test.sql` ("budget holder without two-step verification: requests -> none", "open a request -> REFUSED") | built |
| Append-only audit log, to the second | `invoice_events_immutable` trigger refuses update and delete; `created_at` is `timestamptz` (migration 0006) | `040_invoice_events.test.sql` (update and delete refused) | built |
| Nothing posts without a named approver | Status changes are made only by the database's own functions; `approve_invoice()` records the approver; posting starts only from `approved` (migrations 0024, 0025, 0026) | `130_status_bypass.test.sql` (direct inserts and updates to approved or posting refused); `140_approval.test.sql`; `150_posting.test.sql` | built |
| Approval enforced in the database as well as on screen | `approval_blocker()` and `approve_invoice()` (migrations 0025, 0030) | `140_approval.test.sql` | built |
| Uploaders can't approve their own invoices (nor whoever coded it or verified its bank details) | `approval_blocker()`: uploaded_by, coded_by, bank_verified_by (migration 0025) | `140_approval.test.sql` ("You uploaded this invoice, so someone else must approve it.", and the coding and bank-verification cases) | built |
| Each client's data kept separate | Row-level security on every table, by tenant membership (migrations 0001 to 0003 and later) | `010_rls_enabled.test.sql` (RLS on every table); `020_tenant_isolation.test.sql` (tenant A cannot read or write tenant B) | built |
| Bank details stored encrypted | Only ciphertext columns (`*_encrypted`, with a key version check constraint, migrations 0011 and 0016); AES-256-GCM in `lib/crypto/bank.ts` | `170_xero_bank_details.test.sql`; `tests/unit/xeroBankDetails.test.ts` | built |
| Changed bank details are flagged and held until someone confirms | A flagged invoice cannot be approved (`approval_blocker()`); `verify_bank_details()` (admin, aal2) records who confirmed (migration 0027) | `160_bank_verification.test.sql`; `tests/unit/bankHoldApproveButton.test.ts` | built |
| Five checks on every invoice | Checks engine writes all five results (`lib/checks/engine.ts`); the database refuses an invoice leaving the checks without them (status guard, migration 0024) | `tests/unit/checks.test.ts`; `130_status_bypass.test.sql` | built |
| Duplicate detection | File hash at intake and `findDuplicate` (`lib/intake/hash.ts`, `lib/checks/`) | `tests/unit/checks.test.ts` | built |
| A complete record in one click (print or export the audit trail) | Export and print read `invoice_events` through the user's session; opening either is itself recorded (migration 0036) | `230_audit_export_event.test.sql` | built |
| Search every invoice by supplier or number, any status, any date | `modules/ap/search.ts` through the user's session (RLS applies) | `tests/integration/search.int.test.ts` | built |
| Stored in the UK | Supabase London | none possible in code | **off the page** until the hosted region is confirmed (#9) |
| ICO registered | none: a fact about the company | none | behind `MARKETING_ICO_REGISTERED` |
| Professional indemnity insurance | none: a fact about the company | none | behind `MARKETING_PI_INSURANCE` |
| Forward supplier emails (email in) | Inbound pipeline (`lib/inbound/*`) | `tests/unit/inbound.test.ts` | behind `MARKETING_LIVE_INTAKE` until Week 4 stage C |

## Consequences for the publish flag

Superseded on 2026-12-07: the email claims (claim 1) are no longer on the page unless `MARKETING_LIVE_INTAKE` is on,
so publishing no longer waits for Week 4 stage C. Production refuses to build while a placeholder, the draft privacy
policy or an unset flag remains (`docs/LANDING_PAGE_SPEC.md` section 9). Items marked verify are checked before
publishing.
