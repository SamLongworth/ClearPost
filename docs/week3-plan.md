# Week 3 plan: approve, post and harden

**Status: approved on 2026-12-01 with the decisions below, which override anything else in this file.**
Built in stages, with a report after each: approval first, then posting against a fake Xero. There is no
live demo-company run until the founder says so.

## Decisions (2026-12-01)

1. **Segregation of duties.**
   - The uploader or the last coder **cannot approve at all**, and the button says why. There are no
     non-counting approvals.
   - "Nobody approves their own" also covers anyone who **verified a bank change** on that invoice.
2. **Threshold.** A single approver for now. No two-approver rules are built, but `invoice_approvals` keeps
   room for them later.
3. **Assigned approver.** An admin may approve an invoice assigned to someone else, but **only with a
   comment**, and the audit event is marked as an override.
4. **New suppliers.** No Xero contacts are created. The user creates the contact in Xero and the next sync
   links it.
5. **Approve and post.** One click, as planned.
6. **Xero error text.** Store and show up to 300 characters, to **admins and approvers only**. It is
   excluded from Sentry.
7. **Bill fields.** The founder reviews the field mapping before posting is built. Scopes confirmed from
   Xero's scopes page:
   - `accounting.invoices` covers Invoices and CreditNotes;
   - `accounting.attachments` covers attachments on Invoices and CreditNotes;
   - `accounting.settings.read` covers Organisation, Accounts, TaxRates and TrackingCategories.
8. **Total differs after creation.** Keep the draft, fail the posting, show the reason, and let a retry
   adopt the draft.
9. **Viewers** must also enrol in two-step verification.
10. **Bank verification** is admin-only, and the verifier cannot approve that invoice.
11. **Live posting.**
    - Refused unless the organisation is a demo company.
    - `XERO_ALLOW_LIVE_POSTING` is the only override for now, and it is allowed only in production.
    - **Before the pilot it becomes a per-tenant operator switch.**
12. **Sentry:** yes, at the end of the week, with PII sending off, no document content and the EU region.
    The founder adds the DSN.
13. **Demo company.** The contacts and accounts needed for the tests are listed for the founder to create
    in Xero.

The questions in section 10 are answered by these decisions.

### Additions to the field mapping (2026-12-01, second message)

1. **Finding an existing bill** uses, in order: the Xero document id if saved; then `Reference`, only if the
   first live demo run shows it persists on a bill and is searchable; then contact, `InvoiceNumber`, date and
   total. More than one candidate stops the posting for a person. Nothing is created when it is ambiguous.
   *Built:* `REFERENCE_SEARCH_CONFIRMED = false` in `lib/xero/posting.ts` until the live run.
2. **User-fixable reasons** for a locked period, a currency not enabled, a missing tax type, an archived
   contact or account, and a missing contact. *Built:* checked before sending, with Xero's own validation
   wording classified the same way as a fallback.
3. **Per-line `TaxAmount`** is sent (Xero docs: it can be overridden), and a total mismatch keeps the draft
   and fails. *Built and tested against the fake Xero.*
4. **`Url`** is a bill field and carries only `<APP_BASE_URL>/review-queue/<invoice id>`. *Built.* Whether
   Xero accepts a localhost address is checked in the live run.

### Live Demo Company run (2026-12-02)

Run with `npm run xero:live` (tests/live/xeroDemo.live.ts) against Demo Company (UK) (`IsDemoCompany` true,
`Class` DEMO), through the real posting job, with synthetic PDFs and a cap of 6 documents a run. Reports:
`evals/reports/xero-live-2612021220.json` and `-2612021222.json` (not committed).

| Check | Result |
| --- | --- |
| A. Bill | Posted as a DRAFT with the PDF attached. Total 79.99 as printed. |
| Per-line TaxAmount | Kept as sent (6.66 and 6.67, where Xero would round each to 6.67). TotalTax 13.33. |
| Reference | **Persists** on the draft bill ("Clearpost <id>") and **is searchable** straight after creation: the filter found exactly that bill. Reference search is now on (`REFERENCE_SEARCH_CONFIRMED`). |
| Url | **Refused** with a port: "Custom ports are not allowed in invoice url". The first run's bills were refused, and nothing was created. Url is now sent only for a public https address without a port, so it is left out locally. Accepting a production https Url is still to be confirmed. |
| B. Credit note | Posted as a DRAFT ACCPAYCREDIT, total 60.00, PDF attached. |
| C. Retried post | Killed after Xero created the bill. The re-run found it by contact, number, date and total, recognised it as ours by its Reference, and reused it: one bill. |
| D. Rejected post | Archived account 7650: refused by our check before sending, nothing created. Sent straight to Xero for the record, **Xero accepted it as a draft**, so our check is what stops it. |

Demo Company documents left behind (the demo company resets itself): three DRAFT bills (2612021222-A,
2612021222-C, 2612021220-D-RAW) and one DRAFT credit note (2612021220-B).

### Stage 2 as built (2026-12-02)

Against the fake Xero only; no live posting. Section 2's "five layers" below were the plan; what was built
differs in these ways:

- The posting job key is `invoice.post:<invoice id>:<attempt>` (a retry is a new attempt), queued by a
  trigger when approval requests posting, or by `retry_posting()`.
- `xero_postings` states are `queued`, `working`, `created`, `attached`, `done`, `failed`.
- Finding an existing document follows addition 1 above. `createdByMyApp` is not used, because a bill a
  person entered by hand must also count as a possible duplicate.
- A failed invoice is frozen. To change it, send it back to review (now allowed from `failed`), correct it,
  and approve again; Retry is for fixes made in Xero.

### Stage 3: bank verification (plan, 2026-12-02)

What it is for: the bank check warns on new bank details and fails when they differ from the account on
file. An admin confirms them with the supplier (by phone, on a number already held) and records it.

1. **Who.** Admins only, with two-step verification (decision 10). An approver sees the button disabled with
   the reason. Whoever verifies is recorded on the invoice (`bank_verified_by`) and can then neither
   approve it nor be assigned it (already enforced by migration 0025).
2. **When.** Only on an invoice awaiting approval (needs review, ready or flagged) whose checks have run,
   which has readable bank details and a linked supplier, and whose bank check warned or failed. Not twice
   at once.
3. **What is recorded.** A method (phone call to a number already held, in person, or other) and a note,
   both required. A new append-only table, `bank_verifications`, keeps who, when, the method, the note and
   the masked details (never the details themselves).
4. **One database function, `verify_bank_details(invoice, method, note)`.** It checks all of the above,
   records the verification and the verifier, writes `invoice.bank_verified` to the audit trail (masked
   display, method, "note given"), sends the invoice back to needs review with its checks cleared (so it
   cannot be approved until they run again), and queues the `invoice.bank_verify` job. All in one
   transaction.
5. **The job** (server, service role): decrypts the invoice's bank details, re-seals them under the
   supplier's own record (`supplier_bank_accounts`, status verified, with who, when and the note), marks
   the supplier's other accounts superseded (the supplier has changed bank), writes
   `invoice.bank_account_verified`, and queues the checks again. The bank check then passes against the
   verified account; every other check runs as normal. If the job cannot finish, the verification is
   marked failed, `invoice.bank_verification_failed` is written, and the checks still run (so the
   invoice is flagged again, not left waiting).
6. **Audit gaps closed.** `log_event` refuses the new system event types, and the two stage 2 types it
   missed (`invoice.xero_draft_created`, `invoice.xero_draft_adopted`).
7. **Screen.** On the detail screen, admins get "Verify bank details" (method and note) when the bank check
   warned or failed; the Approval section shows who verified, when and how.
8. **Tests.** Database tests for every rule and refusal, an integration test of the job (re-seal,
   supersede, re-check passes, failure path), and Playwright for the admin flow.

*Built 2026-12-02 (migration 0027).* Differences from the plan above: no unit tests for the action (it only
passes the request to the database function, which the database tests cover); and no Playwright test for the
approver view, because it would reset the seeded approver's two-step setup on every run. Open points:

- Superseding is automatic. A supplier that really uses two accounts would need a "keep the earlier account
  too" option.
- Other open invoices from the same supplier with the newly verified details stay flagged until their checks
  run again. New invoices pass straight away.
- No bank account is ever "on file" until an admin verifies one, because Xero contacts' bank details are not
  synced. So every supplier's first invoice with bank details warns "New bank details".

### Stage 3b: bank details from Xero, keeping earlier accounts, re-checking (plan, 2026-12-02)

Approved by the founder on 2026-12-02 with the strict parser and two additions.

1. **What Xero holds.** `Contact.BankAccountDetails`: one free-text field, also in the paged contact list
   the sync already reads. Demo Company (UK): 4 suppliers hold `NN-NN-NN NNNNNNNNN` (a 9-digit account
   number), 14 hold an empty string, and the field is missing on 2.
2. **Strict parser** (`lib/xero/bankDetails.ts`). Only two forms count:
   - a UK sort code (`NN-NN-NN`, `NN NN NN` or `NNNNNN`), a space or hyphen, then a 6–8 digit account
     number, with nothing else;
   - or a hyphenated sort code followed directly by the account (`NN-NN-NNAAAAAAAA`). That is how Xero
     stores `NN-NN-NN AAAAAAAA` typed into a contact: the live check showed it drops the space. The hyphens
     fix where the sort code ends;
   - an IBAN with a valid mod-97 checksum.

   An empty field is "no details". Anything else is "unreadable", which never matches anything. A field
   missing from the response changes nothing.
3. **Stored like any other account.** The same encryption (sealed under the supplier's record), keyed hash
   and masking, in `supplier_bank_accounts` with source `xero`. Xero's raw text is never stored, not even
   when unreadable.
4. **Ranking.** An admin-verified account (status `verified`) is never overwritten or superseded by a sync.
   If a supplier has any verified account, only verified accounts count as on file. Otherwise Xero's current
   account counts.
5. **The bank check.** A match passes and a mismatch flags. If Xero has no details, today's behaviour
   applies. If Xero's details are unreadable and nothing else is on file, the check warns "Xero holds bank
   details that Clearpost can't read".
6. **Changes between syncs.** Once a supplier has been synced, any change to its Xero bank details (added,
   changed, removed, or now unreadable) writes `xero.bank_details_changed`. An invoice matching *new*
   Xero-sourced details warns "Bank details changed in Xero" until an admin acknowledges the change
   (`acknowledge_xero_bank_change`, audited) or for 7 days, whichever is sooner. The first sync is a
   baseline: no event and no warning.
7. **Keeping earlier accounts.** "Verify bank details" gains "The supplier still uses the earlier account
   too". When it is ticked, earlier accounts are not superseded.
8. **Re-checks.** When a supplier's accounts on file change (a verification applied, a sync change or an
   acknowledgement), the checks run again on that supplier's open invoices that carry bank details. The
   invoice whose verification is still being applied is skipped.

*Built 2026-12-02 (migration 0028).* A field missing from Xero's response counts as no details: Xero leaves
out fields that were never set (9 of 56 Demo Company contacts, including Brightwell and Calder). One addition: a connection synced before this change gets one full
contacts pass (`bankBaseline` cursor). Without it, unchanged contacts would never be read, so their bank
details would never be baselined.

**Live check** (Demo Company, nothing is posted; `npm run xero:live:bank` reads from Xero and reports masked
values only):

1. Run `npm run xero:live:bank`. Expect Brightwell `baselined: true`, `xeroDetailsUnreadable: false` (Xero
   holds no bank details for it), no stored accounts, and invoices CP-BANKCHECK-A and -B both "New bank
   details" (needs review).
2. In Xero (Demo Company), open Contacts, Brightwell Packaging Ltd., edit, and set its bank account number to
   `99-01-23 12345678`. Save.
3. Run `npm run xero:live:bank` again. Expect:
   - one stored account (Xero source, changed today, not acknowledged);
   - a change event "...added (Sort code 99-01-23, account ending 5678)", or "...changed to Sort code
     99-01-23, account ending 5678" if an earlier run had read Xero's value as unreadable;
   - invoice A "Bank details changed in Xero" (needs review);
   - invoice B "Bank details differ" (flagged).
4. In Clearpost, sign in as an admin, open invoice A (the link in the report) and click "Acknowledge bank
   change in Xero".
5. Run `npm run xero:live:bank` a third time. Expect the account acknowledged, invoice A "Bank details match"
   and invoice B still flagged.

**Result (2026-12-02): passed** on the final run of each step, against Demo Company (UK). On the way it found
two real problems, both fixed with tests:
- Xero leaves the field out for contacts never given details, so those were not baselined
  (commit d8c2027);
- Xero stores `NN-NN-NN AAAAAAAA` as `NN-NN-NNAAAAAAAA`, which was read as unreadable (commit e212b64).

Xero facts below were checked in Xero's developer documentation on 2026-12-01: idempotent requests, Invoices,
Credit Notes, Attachments and Organisation. Each is marked *(Xero docs)*. Anything not confirmed there is
marked *(to confirm against the demo company)*.

## Contents

1. Approval (phase 1)
2. Posting to Xero
3. When posting fails
4. Audit events
5. Testing: the Xero demo company only
6. The rest of Week 3 from the brief
7. Department approval (phase 2, not built) and how phase 1 fits it
8. What already built has to change
9. Build order, migrations and the Week 3 gate
10. Questions for you

---

## 1. Approval (phase 1)

### Who can approve

- **Who.** Only members with the `admin` or `approver` role, signed in with two-step verification (`aal2`).
  The database enforces this.
- **Recorded.** Every approval records a named person and the time to the second. The existing
  `approver_id` / `approved_at` and `second_approver_id` / `second_approved_at` columns hold the result. A new
  append-only `invoice_approvals` table holds every decision (see below).
- **Assigned approver.** New columns on `invoices`: `assigned_approver_id`, `assigned_by` and `assigned_at`.
  An admin or approver can assign an invoice to a named approver from the detail screen. While an assignment
  is set, only that person can give the deciding approval (question 3 covers admin override). Assigning is
  audited.

### Segregation of duties

- **Who prepared it.** New columns record who prepared each invoice:
  - `uploaded_by`, set by the database to the signed-in user on upload. Emailed invoices have none.
  - `coded_by`, set by the database to the last user who changed the nominal code, tax rate or cost centre.
- **Rules, enforced in the database, not the UI:**
  1. Nobody approves twice. The two approvals must come from two different people.
  2. The uploader or coder ("preparer") may approve, but their approval never counts as the deciding one.
     An invoice they prepared needs an approval from someone else before it is approved. In practice a
     preparer cannot be the only approver. If you meant "a preparer can never approve at all", that is a
     one-line change (question 1).
  3. "Nobody approves their own": I read this as no approving an invoice you uploaded or coded, which rule 2
     covers. If it should also cover, for example, an invoice from a supplier the approver is linked to,
     say so (question 1).
  4. **Above the threshold.** If `tenant_settings.approval_threshold` is set and the gross amount is at or
     above it, two different people must approve, and neither of the two may be the only non-preparer
     (question 2).
  5. **Ready or needs review only.** Only a `ready` or `needs_review` invoice whose checks have run
     (`checked_at` is set) can be approved. A `flagged` invoice never can. This is already enforced by
     migrations 0023 and 0024.

### How approval happens, technically

- **One database function.** Approval moves to a single function, `approve_invoice(invoice, comment,
  post_now)`. It is a `security definer` function that:
  - checks the role, `aal2`, the status, `checked_at`, the assignment and the segregation rules in one
    transaction;
  - writes the approval row and the audit event in that same transaction.
- **No direct updates.** Setting `status = 'approved'` by a direct update is removed from what users may do,
  so the function is the only way.
- **Other decisions.** `reject_invoice(invoice, comment)`, `assign_invoice(invoice, approver)`,
  `send_back_to_review(invoice, comment)` and `hold_invoice(invoice, note)` follow the same pattern. They
  need the role and `aal2`, and they are audited.
- **Comments.** Rejecting, sending back and holding need one; approving may have one.
- **Approve and post.** The primary action, "Approve and post draft bill to Xero", calls
  `approve_invoice(…, post_now => true)`. That marks the invoice approved and requests posting in one step.
  The queue's "Post N to Xero" posts invoices that are already approved. Approval and posting are separate
  steps underneath, which is what phase 2 needs (section 7).
- **Bank details verified.** "Mark bank details verified" requires a note, `aal2` and the admin role
  (question 10). The supplier's bank details are re-sealed on the server under the supplier's own record,
  the change is written to the audit log, and the checks run again (the job may set `checked_at` again).
  The bank check then passes against the verified account.
- **On hold.** "Hold and contact supplier" sets a hold (`held_at`, `held_by`, `hold_note`) rather than a new
  status. The queue shows "On hold" and an invoice on hold cannot be approved until the hold is released.
- **Approvers must enrol.** Today only admins are forced through two-step enrolment. Approvers will be too,
  since they can't approve without it.

### Approval data

`invoice_approvals` is append-only, like `invoice_events`:

| Column | Meaning |
| --- | --- |
| `invoice_id`, `tenant_id` | the invoice |
| `approver_id` | who decided (`auth.uid()`, never passed in) |
| `decision` | `approved` or `rejected` |
| `comment` | optional for approval, required for rejection |
| `kind` | `ap` in phase 1; phase 2 adds `department` |
| `request_id` | null in phase 1; phase 2 links the department approval request |
| `counted` | whether this approval counted towards the rules (a preparer's does not) |
| `created_at` | to the second |

The invoice's `approver_id` and `second_approver_id` are filled from the counted approvals, so the existing
queue columns keep working.

---

## 2. Posting to Xero

### What is posted

| Clearpost | Xero *(Xero docs)* |
| --- | --- |
| Invoice | Bill: `PUT /Invoices` (PUT only ever creates; POST can update), `Type = ACCPAY`, `Status = DRAFT` |
| Credit note | `PUT /CreditNotes`, `Type = ACCPAYCREDIT`, `Status = DRAFT`, amounts sent positive |
| Supplier | `Contact: { ContactID }` only. The contact must already exist in Xero, and sending other contact fields would update the contact, so we never send them. |
| Supplier's invoice number | `InvoiceNumber`. For bills this is *non-unique* and shows as "Reference" in Xero's interface, so Xero itself does not stop a duplicate bill. |
| Our own marker | `Reference = "Clearpost <invoice id>"` on bills, so we can find our own bill again (see idempotency). Credit notes have no `Reference` for `ACCPAYCREDIT`, so they are found another way. |
| Dates, currency | `Date`, `DueDate` (left out if not printed), `CurrencyCode` |
| Link back | `Url` → the invoice's detail page in Clearpost ("Go to Clearpost" in Xero) |
| Lines | `LineAmountTypes = Exclusive` (our stored lines are net-based); `Description`, `Quantity`, `UnitAmount` (with `unitdp=4`), `AccountCode` (nominal), `TaxType`, `Tracking` (cost centre, at most 2 categories). `TaxAmount` is set from our line VAT, so Xero's VAT matches the supplier's printed VAT instead of being recalculated. |
| PDF | `PUT /Invoices/{InvoiceID}/Attachments/{FileName}` (or `/CreditNotes/...`), raw bytes with `Content-Type` and `Content-Length`. 10 attachments per document. Size limit: 10 MB on the Attachments page, 25 MB on the Invoices page; our files are capped at 10 MB, so both are met. PUT to the same file name **overwrites**, so re-attaching is safe. File names avoid `< > : " / \ | ? * +`. |

### Checks before anything is sent

Approval with "post now" is refused, with a plain-English reason, if any of these fails:
- the tenant's Xero connection is `connected`;
- the organisation is a demo company (section 5);
- the supplier is matched to a Xero contact (question 4 covers new suppliers);
- the nominal code is an active account;
- every tax type is active;
- the tracking options still exist;
- the currency is set.

The same checks run again inside the posting job, because things can change in between.

### Idempotency: a retry can never create a second bill

Xero's `Idempotency-Key` is only remembered for **6 minutes** *(Xero docs)*, and a request that failed inside
Xero returns the cached error, not a retry. So Xero's key alone is not enough. Five layers:

1. **One posting at a time per invoice.** Approval sets `status = 'posting'` with a conditional update
   (`where status = 'approved'`) and queues `invoice.post` with the fixed idempotency key
   `invoice.post:<invoice id>`. Two workers can never post the same invoice.
2. **A posting record that is checkpointed.** A new table, `xero_postings`, holds one row per invoice:
   `attempt`, `idempotency_key`, `state` (`started`, `created`, `attached`, `done`, `failed`),
   `xero_document_id`, `xero_type`, `connection_id` and `xero_org_id`. The moment Xero returns the new
   document's id, it is saved, before anything else happens.
3. **Look before creating.** If there is no saved id but an earlier attempt may have reached Xero (no
   response, a timeout, a crash), the job first searches Xero:
   - Bills: `GET /Invoices?createdByMyApp=true&where=Type=="ACCPAY" AND Reference=="Clearpost <id>"`
     *(both optimised filters, Xero docs)*.
   - Credit notes, which have no `Reference`: `createdByMyApp=true` plus contact, number, date and total.
   - If it finds the document, it adopts it instead of creating another.
4. **Xero's own key within the 6 minutes.** Each create sends `Idempotency-Key: clearpost:<invoice
   id>:<attempt>`. That is under the 128-character limit, unique per app and never reused for a different
   body. A transient retry inside the 6 minutes therefore gets the original answer.
5. **The attachment is safe to repeat.** It uses PUT to a fixed file name (overwrite), so attaching again
   never adds a duplicate.

Only after the document exists and the PDF is attached does the invoice become `posted`, with
`xero_invoice_id` and `posted_at` set.

Two things to confirm against the demo company: that the `Reference` filter finds a draft bill straight
after creation, and that a credit note lookup by number and contact is reliable.

### Token refresh

This uses the Week 1 token manager unchanged:
- Tokens are refreshed when fewer than 5 minutes remain, with one forced refresh and retry on a 401.
- Rotating refresh tokens are settled with a version counter.
- If Xero rejects the refresh token, the connection becomes `needs_reauth`.

A posting job that meets `needs_reauth` does not fail the invoice. It waits (status stays `posting`, labelled
"Waiting for Xero to be reconnected"), re-checks hourly without using up attempts, and continues once an
admin reconnects. Tokens and response bodies are never logged or stored.

### Rate limits

Per organisation: 60 calls a minute, 5 at once, and 1,000 a day on the Starter tier (5,000 on paid tiers).
These come from the Week 1 notes in `docs/xero.md`. The existing client is extended from GET to PUT and
keeps the same behaviour:
- It stops itself at 5 calls left in the minute.
- On a 429 it pauses the connection for exactly `Retry-After`, then requeues without using up an attempt.

Idempotent requests still count against the limits *(Xero docs)*. A post costs 2 to 4 calls: the optional
search, the create, the attachment and occasionally a read. When the daily allowance runs low, posting is
held, not failed.

---

## 3. When posting fails

| What happened | Invoice | What the user sees | Retry |
| --- | --- | --- | --- |
| Network error, timeout, Xero 5xx | stays `posting` | "Posting, retrying" | Automatic, backing off from 30 s to 1 h, 8 attempts; the search step (section 2) prevents duplicates |
| Rate limited (429) | stays `posting` | "Waiting for Xero's limit to reset" | Automatic at `Retry-After`; attempts not used |
| Connection needs reconnecting | stays `posting` | "Waiting for Xero to be reconnected" | Automatic after reconnection |
| Xero rejects the bill (400 validation: archived account, locked period, unknown tax type, contact archived) | `failed` | A plain-English reason | Manual, after fixing the cause |
| Attachment rejected after the bill was created | `failed`, with the Xero draft id kept | "Draft bill created, PDF not attached" | Manual retry attaches only; it never re-creates |
| Totals differ (Xero's total ≠ our gross after creation) | `failed`, Xero draft kept | "Draft bill in Xero has a different total" | Manual: fix in Xero, then mark resolved (question 8) |
| Automatic retries used up | `failed` | "Could not post after several attempts" | Manual |

**Seeing failures.**
- The review queue gets a **Failed** tab, with count and reason.
- The detail screen shows the failure, the Xero draft's link if one exists, and a **Retry posting** button
  for admins and approvers with `aal2`.
- An admin-only **Errors** page lists dead jobs of every type (sync, intake, extract, check, post) with
  their safe messages. This is the brief's "error view".

**Retrying.** A retry calls `retry_posting(invoice)`:
- It checks the role, `aal2` and that the status is `failed`.
- It increments the attempt and queues a fresh job.
- Because the saved Xero id and the search come first, a retry continues where the last attempt stopped
  and never creates a second bill.
- Retrying is audited.

**Xero's validation messages** arrive in the response body. By default I store only our own mapped reason
plus Xero's validation **message text**, capped at 300 characters, never the body itself. These messages
name codes and fields, never tokens or bank details. Question 6 asks whether that is acceptable or whether
you want our mapped reasons only.

---

## 4. Audit events

Every step writes an `invoice_events` row. They are system events, so users can't forge them through
`log_event` (migration 0024 already blocks system types).

| Event | Actor | Detail (never tokens, bank details or invoice contents beyond our own summary) |
| --- | --- | --- |
| `invoice.assigned` / `invoice.unassigned` | user | assignee |
| `invoice.approved` | user | approval number (first, second), counted or not, comment present |
| `invoice.approval_not_counted` | user | reason (preparer) |
| `invoice.rejected` | user | comment present |
| `invoice.sent_back` | user | comment present |
| `invoice.held` / `invoice.hold_released` | user | note present |
| `invoice.bank_verified` | user | masked display, note present |
| `invoice.coding_changed` | user | (exists) |
| `invoice.post_requested` | user | |
| `invoice.posting_started` | system | attempt |
| `invoice.posting_waiting` | system | rate limit, reconnect |
| `invoice.posting_adopted` | system | found an earlier draft instead of creating |
| `invoice.posted_to_xero` | system | Xero document id, type |
| `invoice.attachment_added` | system | file name |
| `invoice.posting_failed` | system | our reason |
| `invoice.posting_retried` | user | attempt |

Comment text is stored on `invoice_approvals`, not in events. The new system event types are added to the
`log_event` deny list.

---

## 5. Testing: the Xero demo company only

- **Enforced in code, not by convention.** Before each post, the job reads `GET /Organisation` (scope
  `accounting.settings.read`, already granted) and refuses unless `IsDemoCompany` is `true` *(Xero docs:
  `IsDemoCompany` and `Class = DEMO`)*. Only an operator setting, `XERO_ALLOW_LIVE_POSTING=true`, intended
  for the pilot and later, lifts the guard. It defaults to off, and is refused outside production
  (question 11). The result is cached per connection for an hour and re-read on reconnect.
- **Automated tests never call Xero.** Unit and integration tests use a fake Xero (an injected `fetch`).
  They cover:
  - create;
  - a timeout after creation, then a retry that adopts the existing draft instead of duplicating it;
  - 429 with `Retry-After`;
  - 401 then refresh;
  - `needs_reauth`;
  - 400 validation;
  - an attachment failure;
  - a total mismatch;
  - two workers at once.

  Each asserts exactly one document is created.
- **Live checks with you watching.** Against the demo company, with you watching, a short script posts:
  - one bill;
  - one credit note;
  - one retried post (it kills the job after the create, re-runs it and shows one bill);
  - one rejected post.

  I would run it only when you say so, and the demo company resets itself. Nothing is ever posted to a real
  organisation.
- **The Week 3 gate test.** End to end, a forwarded email (the recorded Postmark payload) becomes a draft
  bill with the PDF in the demo company, with a full audit trail, and re-running the job never creates a
  duplicate bill.

---

## 6. The rest of Week 3 from the brief

- **Retention job.** Deletes stored PDFs `retention_days` after an invoice is posted or rejected. It also
  sweeps orphaned uploads (`docs/invoice-intake.md`). Deletion is audited, and the invoice keeps its data.
  The detail screen then shows "Document deleted after posting".
- **Dead letters and the error view:** see section 3.
- **Sentry.** Errors only, with `beforeSend` stripping:
  - request bodies, cookies and headers;
  - every invoice field;
  - anything that looks like a token, key or bank number.

  It is tested with a fake transport so nothing reaches Sentry from tests. It needs a DSN you provide
  (question 12).
- **Basic metrics** on an admin page: invoices processed, auto-ready rate, failures and AI cost per invoice,
  for the period.
- **Carried over.** Re-run the checks after bank verification or an edit; the Home alert for inbound
  emails; and the inbound items that need a Postmark account (`docs/inbound-email.md`).

---

## 7. Department approval (phase 2, separate and optional; not built)

**What it does.** An AP user sends an invoice for approval to a named person or a department, for example
the Head of Marketing. That person:
- gets an email holding **only a notification and a link**;
- signs in with two-step verification;
- sees **only invoices assigned to them**;
- approves or rejects with a comment.

The invoice then returns to the AP queue as "Approved by marketing", ready to post. Every step is audited.
Approval is never possible by replying to the email or by following a link without signing in.

**Later, not now:** department and approver settings, routing rules by supplier or amount, reminders,
delegation and push notifications.

**How phase 1 is designed so phase 2 needs no rework:**

| Phase 2 needs | Phase 1 provides |
| --- | --- |
| A record of a department's decision | `invoice_approvals.kind` (`ap` now, `department` later) and `request_id`; the same append-only table and the same `approve_invoice` and `reject_invoice` functions, which take an optional request id |
| "Approved by marketing, ready to post" | Approval and posting are separate steps (`post_now`), so a department approval can approve without posting; the label comes from the counted approval's request |
| Send to a named person | `assigned_approver_id` exists in phase 1; phase 2 adds `approval_requests` (invoice, requested_by, assignee user *or* department, state, comment, decided_at) and `departments` / `department_members` |
| Assignees see only their own invoices | Phase 1 moves every invoice read policy onto one function, `can_view_invoice(tenant, invoice)` (see section 8); phase 2 adds a restricted role whose branch of that function is "has a pending or decided request assigned to me" |
| Two-step verification before seeing anything | Phase 1 makes invoice reads require `aal2` for any role that can approve; phase 2's role is forced to enrol before the app opens |
| A link that never approves by itself | Phase 1's decisions are only through the `aal2`-checked functions, never through a GET or a token in a URL; phase 2's email link only opens a page |
| Notification email | Outbound email arrives with Postmark (`docs/inbound-email.md` already plans a sender); phase 2 sends a fixed template with no invoice data |
| Audit | Phase 1 event names; phase 2 adds `invoice.approval_requested`, `invoice.department_approved`, `invoice.department_rejected` and `invoice.approval_request_email_sent` |
| Segregation of duties | The same rules: the person who sent it for approval is a preparer for that approval |

---

## 8. What already built has to change

For phase 1:

1. **Direct approval by update is removed.** Migrations 0023 and 0024 currently let a user set
   `status = 'approved'` with an update (only from ready or needs review, once checked). Phase 1 moves
   approval into `approve_invoice` only.
   - Two Week 1 database tests (`030_roles` and `070_mfa`) and the bypass test (130) approve by direct
     update. They will be rewritten to use the function and to assert the direct update is refused.
2. **Approvers are forced to enrol** in two-step verification, as admins already are. A change in the proxy
   and the MFA page.
3. **`uploaded_by` and `coded_by` are new.** They are set by database triggers, never by the app. The upload
   route and the coding action need no change; existing invoices have none, which makes them look like
   emailed invoices for the rules.
4. **The detail screen's actions go live** (approve and post, assign, hold, verify, reject, retry), with
   their disabled states and reasons. The queue's "Post N to Xero" works, and a Failed tab is added.
5. **The Xero client** gains PUT for JSON bodies and raw attachment bytes, with the same rate-limit and
   token behaviour. Today it is GET-only.

For phase 2, done in phase 1 so phase 2 needs no rework:

6. **Invoice read policies.** Every policy on `invoices`, `invoice_lines`, `invoice_events`,
   `invoice_bank_details` and the storage-backed file route currently use `is_member(tenant)`, which would
   let any member see every invoice. Phase 1 switches them to `can_view_invoice(tenant, invoice)`, which for
   now means the same as `is_member`, with tests. Phase 2 then changes only that function.
7. **Reads of invoices at `aal1`.** Today any member can read invoices before completing two-step
   verification (only writes and the connections and settings reads require `aal2`). Phase 1 requires `aal2`
   for invoice reads for admins and approvers. Viewers would follow when forced to enrol (question 9).
8. **`membership_role`** has `admin`, `approver` and `viewer`. Phase 2 adds a restricted value (for example
   `budget_holder`). That is additive, but every `has_role` call that lists roles must keep the new role out,
   which phase 1's tests will pin.
9. **`tenant_member_names`** returns every member's name to any member. That is fine for phase 1. For
   phase 2's restricted role, it should return only the people involved in their invoices; that is a phase 2
   change, noted here.

Nothing built in Weeks 1 and 2 needs to be thrown away. Items 1 to 7 are phase 1 work anyway.

---

## 9. Build order, migrations and the Week 3 gate

Each step is committed separately, with tests, after your approval of this plan.

1. **Migration 0025, approvals.**
   - `uploaded_by` and `coded_by` (with triggers), the assignment and hold columns, and `invoice_approvals`.
   - The functions `approve_invoice`, `reject_invoice`, `assign_invoice`, `send_back_to_review`,
     `hold_invoice` and `release_hold`.
   - `can_view_invoice` and the policies switched to it, and `aal2` for invoice reads.
   - Approval removed from the direct-update path.
   - Database tests for every rule and every bypass, extending 130.
2. **The detail screen and queue actions;** approver enrolment.
3. **Migration 0026, posting:** `xero_postings`, `retry_posting`, and the new event types on the `log_event`
   deny list.
4. **The Xero writer:** PUT, attachments, the organisation check, mapping bills and credit notes, the search
   and adopt step; with fake-Xero tests.
5. **The posting job and failure states;** the Failed tab, Retry and the Errors page.
6. **Bank verification** with re-sealing, then re-checks.
7. **Retention job,** Sentry (once you give a DSN) and metrics.
8. **Live demo-company run,** only when you say so; then the Week 3 gate.

Migrations 0022, 0023 and 0024 must be pushed before 0025. As before, I write migrations and you push them.

---

## 10. Questions for you

1. **Segregation of duties.** Is the reading in section 1 right? A preparer (uploader or last coder) may add
   an approval but it never counts; someone else must approve. Or must a preparer be unable to approve at
   all? And does "nobody approves their own" mean anything beyond invoices they uploaded or coded?
2. **Two approvers above a threshold.** Should `tenant_settings.approval_threshold` require two different
   approvers at or above that gross amount? (Default: yes, if set.)
3. **Assigned approver.** While an invoice is assigned to someone, may an admin still approve it (audited
   as an override), or only the assignee? (Default: only the assignee; an admin can reassign.)
4. **New suppliers.** Xero needs an existing contact for every bill. Week 1 decided contacts are read-only.
   Should Clearpost create the contact in Xero? That needs the `accounting.contacts` write scope, and every
   client would reconnect once. Or should the user create it in Xero, after which the next sync links it?
   (Default: create it in Xero first, then "Sync now"; nothing new to consent to.)
5. **Approve and post.** Should the primary action approve and post in one step (default), with "Post N to
   Xero" for already-approved invoices? Or should approval and posting always be two separate clicks?
6. **Xero's validation messages.** May we store and show Xero's validation message text (up to 300
   characters, never the full body; it names codes and fields, not tokens or bank details)? Or only our own
   mapped reasons?
7. **Bill fields.** Confirm: supplier's number in `InvoiceNumber`, `Reference = "Clearpost <id>"`, `Url`
   linking to Clearpost, `TaxAmount` set from the supplier's VAT, due date left out when not printed (Xero
   then uses the contact's default terms).
8. **Totals that differ in Xero.** If Xero's total differs from the invoice after creation, is "failed, draft
   kept, fix in Xero then mark resolved" right? Or should we delete the draft (allowed for DRAFT bills,
   Xero docs) and fail cleanly?
9. **Two-step verification for viewers.** Should viewers also be forced to enrol, so that every invoice read
   needs `aal2`? (Default: yes; it also matches phase 2.)
10. **Bank verification.** Should "Mark bank details verified" be admin-only (default), or approvers too?
    And may the person who verifies be the one who then approves?
11. **The demo-company guard.** Agree that posting to any organisation that isn't a demo company is refused
    unless `XERO_ALLOW_LIVE_POSTING=true`, and that this setting is refused outside production?
12. **Sentry.** Do you want Sentry this week? If so, provide a DSN in the environment (I won't open it).
    Otherwise errors keep going to the server log with the existing safe descriptions.
13. **The Xero demo company.** Is your demo company still connected locally? Its contacts must include the
    suppliers of the invoices we post (or follow question 4).
