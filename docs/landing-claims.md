# Landing page claims register

> The register for the simplified page of 2026-12-09 is the first section below. The sections after it were written for
> the earlier pages and stay as the record.

Spec: `docs/LANDING_PAGE_SPEC.md` section 0.3. One row per factual claim in the spec's copy, the feature behind it, and
its status as of 2026-12-02. Status: **built** (in code and tested), **partly** (some of the claim is true),
**not built** (not true today), **verify** (code suggests yes, but it needs a live check or a decision).
Nothing here changes copy; gaps are reported, not hidden.

## The simplified page (2026-12-09)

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
