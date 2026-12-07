# Landing page claims register

Spec: `docs/LANDING_PAGE_SPEC.md` section 0.3. One row per factual claim in the spec's copy, the feature behind it, and
its status as of 2026-12-02. Status: **built** (in code and tested), **partly** (some of the claim is true),
**not built** (not true today), **verify** (code suggests yes, but it needs a live check or a decision).
Nothing here changes copy; gaps are reported, not hidden.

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
