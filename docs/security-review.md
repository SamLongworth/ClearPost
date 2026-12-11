# Security review, 9 December 2026

An internal review of the whole application by its developer (Claude), at commit `34c3931` plus the fixes below.
Not an independent penetration test: that is still planned before Clearpost is sold widely.

## Method

Every way into the app was listed and read: 13 API routes, 9 files of server actions, the request proxy, the
sign-in and invitation flows, and the 20 places that use the service role (the key that bypasses row-level
security). Each was checked for: who may call it, whether it checks the organisation and role itself, how its
input is validated, what it logs, and what it returns on failure. Where a question depended on Supabase's own
behaviour (two-step verification), it was tested against the local Supabase stack rather than assumed. Also run:
`npm audit` (production dependencies), searches for unsafe HTML, dynamic code and sensitive logging.

## Findings

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| 1 | Medium | The "set your first password" action accepted any signed-in session, so a stolen session could change an existing account's password without the current one. | **Fixed:** only for an account still waiting for its first password, within two hours of signing in from the invitation (`app/(auth)/invitationActions.ts`). The invitation journey's browser test still passes. |
| 2 | Medium | Display names come from data each user can edit about themselves. A staff member could rename themselves to look like a colleague on screens and in audit exports. The audit trail itself stores the person's fixed id, so the record is correct; only the name shown is affected. | **Fixed** (migration 0044): names live in `member_profiles`, set at account creation or by an admin (audited), never by the person; every list of names reads them. Database test 290 and the team integration test prove a self-rename changes nothing. |
| 3 | Low (functional) | There is no "forgot password" flow; a person who forgets theirs needs the operator. | **Fixed:** "Forgot your password?" on sign-in sends a one-time link through Clearpost's own email (same answer for any address, at most three an hour); two-step verification is still required afterwards. |
| 4 | Low | Signed-in admins and approvers could write audit lines with the names the email intake uses (for example a forged "Email dropped"). | **Fixed** in migration 0042 (database test 270). |
| 5 | Low | A purge refused for being too early still deleted the client's files first. | **Fixed** in stage G before release: every condition is checked before anything is deleted (integration test). |
| 6 | Low, accepted | Session cookies are readable by the page's own scripts (Supabase's design for its browser client). | Accepted: a strict nonce-based Content Security Policy blocks injected scripts, the app renders no raw HTML, and every page is server-rendered. |
| 7 | Low, accepted | Admins and approvers may write audit lines of event types not reserved for the system (the app uses this for uploads, coding changes and Xero connect/disconnect). The line is always recorded under their own identity. | Accepted; the system-only list grows with each new system event (0042). |
| 8 | Info | Invoice PDFs are served inline from the app's own address. | Accepted: browsers' PDF viewers do not run document scripts with the page's privileges; responses are no-store, nosniff, no-referrer, and only real PDF, PNG or JPEG files are served. |

## Checked and sound

- **Request proxy:** signed-out visitors are sent to sign in; only fixed public paths are open (sign-in, the
  invitation landing page, the health check, the walkthrough form, the cron and email webhooks, which
  authenticate themselves). Development tools return 404 outside development.
- **Two-step verification:** required for every role before any page; enforced again by the database for writes
  and sensitive reads. **Tested:** a password-only session cannot enrol its own authenticator or remove the real
  one (`tests/integration/mfaBypass.int.test.ts`).
- **Organisation separation:** every client table has row-level security; screens read through the person's own
  session; every service-role use checks the organisation and role first. 786 database checks, including
  cross-organisation attempts.
- **Server actions and routes:** every one checks the role, validates ids as UUIDs, and leaves decisions to the
  database's checked functions. State-changing routes check the request's origin; Next.js checks it for actions.
- **Documents:** served only after the database confirms access, only the invoice's own stored path, never a
  storage link. The bucket is private with no client policies; uploads use one-time signed targets at fixed paths.
- **Xero:** state sealed in an encrypted, short-lived cookie bound to the admin and organisation; the callback
  re-checks both; exactly one organisation; demo only outside production; an organisation cannot be connected to
  two clients; tokens encrypted (AES-256-GCM) and revoked on disconnect.
- **Webhooks:** the email webhook's shared secret is compared in constant time; the cron route's too.
- **Public form:** honeypot, minimum fill time, signed form token, hourly limit per hashed IP, size limits,
  nothing the visitor typed echoed back as HTML.
- **Email:** fixed templates refuse unexpected fields; supplier names cannot add lines or headers; links only open
  pages; tracking off.
- **Secrets and logging:** every log line checked; none prints a token, key, address, body or invoice content.
  The deployment guard refuses missing, malformed or reused secrets.
- **Dependencies:** `npm audit --omit=dev`: 0 known vulnerabilities.
- **AI:** documents are untrusted; the reply is parsed into fixed fields; a prompt-injection test proves nothing
  is approved or posted.

## Settings to make in production (you)

In the production Supabase project, Authentication settings:
- **Leaked password protection:** on (Pro).
- **Minimum password length:** 12, with letters and digits required.
- **Secure password change** (re-authentication to change a password): on.
- **Rate limits** for sign-in and verification: keep Supabase's defaults or lower.
- **Sessions:** a time-box (for example 12 hours) and an inactivity timeout (for example 1 hour), for a finance app.
- **Organisation MFA** for your own Supabase, Vercel, Postmark, Anthropic, Xero developer, GitHub and Cloudflare
  accounts: on. These accounts are the keys to everything.

## Integrations and operations pass, 10 December 2026

Part 4 of the end-to-end review (`/code-review ultra` covers parts 1 to 3), read at `main` f6d7716: Xero (sign-in,
tokens, sync, posting), email in and out, notifications, monitoring, offboarding, the operator tasks and scripts,
and the deployment settings. Code reading only; nothing on staging was changed.

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| 9 | Medium | **Phishing through Clearpost's own emails.** The supplier name and invoice number in emails (approval requests to budget holders, "assigned to you", "not posted to Xero", "approved or rejected") are the text the AI read off the document, which anyone who knows an intake address can send. Up to 120 characters reach the subject and body, line breaks removed but links kept, so an invoice whose supplier name reads like "Urgent: confirm your bank details at evil.example/x" puts a clickable link in an email that really comes from Clearpost. Budget holders are outside the accounts team and the most likely to click. | **Fixed:** emails use the matched Xero supplier's name when there is one; document-read text has anything link-like or address-like replaced with "[link removed]" and is cut to 60 characters (`documentText`, `lib/email/templates.ts`; unit tests in `tests/unit/emailDocumentText.test.ts`). |
| 10 | Medium (operational) | **`npm run vercel:env:staging` silently replaces the encryption keys.** Each run generates new `ENCRYPTION_KEYS`, `BANK_HASH_KEY`, `CRON_SECRET` and `MARKETING_LEAD_SECRET` and overwrites the old ones, without checking whether they exist; its own failure message says to run it again. On a live project that makes every stored Xero connection and every encrypted supplier bank detail unreadable, and verified bank accounts stop matching. Only the warning in the script's comment stands in the way. | **Fixed:** the script lists the project's variables first and generates only the secrets that do not exist; existing ones are kept exactly as they are and it says so (unit tests in `tests/unit/vercelEnvKeep.test.ts`). Rotating a key remains a separate procedure (a new key version alongside the old). |
| 11 | Low | **Offboarding deletes the Xero keys but does not revoke Clearpost's access in Xero.** The stop step has the keys and could revoke the grant itself, as Disconnect does; instead it relies on the client pressing Disconnect or removing Clearpost in Xero (documented in `docs/offboarding.md`). The keys are gone, so Clearpost cannot use the grant, but the client still sees Clearpost connected in Xero, and the grant counts against the app's connection limit. | **Fixed:** the stop step disconnects at once and queues a `xero.revoke` job; the worker, which holds the encryption keys, revokes in Xero and then deletes the keys, recording whether Xero confirmed it (`revokeConnection`, `lib/xero/connection.ts`; offboarding integration test). |
| 12 | Low | **`operator:live-posting` changes a project without the "type the project twice" confirmation** that every other operator task asks for. It prints which project it is about to change and then changes it. | **Fixed:** a change needs `--confirm-ref` repeating the project's ref (`local` for the local stack); status checks need nothing. |
| 13 | Info | The Xero callback marks the connection "connected" before the tokens are stored. If storing them fails, the page says connected until the next sync marks it as needing reconnection. | Accepted: no data is exposed and it corrects itself; could be reordered with the fixes above. |

**Checked and sound:**
- **Xero sign-in:** an encrypted, short-lived cookie tied to the admin and organisation that started it, with the
  state compared in constant time and the finishing person checked again.
- **Xero data:** tokens are sealed per connection (a token copied to another row will not decrypt), refreshed with
  optimistic locking, and never logged.
- **Xero organisations:** outside production, only a Demo Company can be connected, decided by Xero's own answer.
- **Posting:** never makes a second bill. It checks the saved id, then its own reference, then contact, number,
  date and total, and stops for a person when unsure. It checks the totals, locked periods, archived contacts,
  accounts and tax rates.
- **The email webhook:** credentials compared in constant time, and the same answer for every unknown or
  unentitled address, so addresses cannot be probed. It is once-only, has a body size cap, and never stores or
  logs the subject, body or headers.
- **Forwarded emails (.eml):** read by a bounded reader that never throws.
- **Email links:** built from `APP_BASE_URL` only, never from the request, so a reset link cannot be redirected.
  Plain-text emails only, with control characters removed from every inserted value.
- **The worker:** its endpoint needs the cron secret, compared in constant time.
- **Error reports:** Sentry events are rebuilt from an allow-list, with no request, user or document data.
- **Offboarding:** every purge condition is checked before anything is deleted. Spreadsheet formulas are
  neutralised in the export, and bank details are never exported.
- **Operator tasks:** `ops:entitlement`, `ops:offboard`, `demo:seed` and `staging:review-org` all make you type
  the target project twice. `db:push` needs a person at the keyboard and confirms each step.

## End-to-end review, 10 December 2026: Tier 1

Three cloud reviews (`/code-review ultra` on parts 1 to 3: database, sign-in and screens, the accounts payable
engine) returned 30 findings. Tier 1 is the security and money ones, fixed on branch `fix/review-tier1` with
migration 0049 (`20261221000049_review_tier1.sql`). Each was confirmed against the code before fixing; tests are
named in the status column. Tiers 2 and 3 are listed in the plan and still open.

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| T1.1 | High | **A password could be changed without the current one.** The "first password only" check read a flag in user_metadata, which the person can write themselves, and Supabase's "secure password change" was off, so a stolen session could set a new password and lock the owner out. This undid security finding 1. | **Fixed:** the flag is in app_metadata (server-only), moved by 0049; the password is set through the admin API after our checks (`lib/auth/firstPassword.ts`); `secure_password_change` is on locally. **You:** turn on "Secure password change" in the hosted projects' Auth settings. Integration test `firstPassword.int.test.ts`. |
| T1.2 | High (functional) | **"Forgot your password?" did not work for anyone with two-step verification.** Confirmed on the local stack: Supabase refuses a password change from the reset link's session (`insufficient_aal`), and every staff member has two-step verification. | **Fixed** by the same change: the server sets the password. Integration test. |
| T1.3 | Medium | **Forged audit lines.** log_event refused a list of system event types; two added in 0047 (module changes, cleared approvals) were missing, so an admin could write them. | **Fixed:** an allowed list of the five types the app writes for a person; everything else, including types added later, is the system's. Database test 130. |
| T1.4 | Medium | **An admin could rename people in other organisations** (a name is stored once per person). | **Fixed:** a rename is refused when the person also belongs to an organisation the admin does not administer. Database test 330. |
| T1.5 | Medium | **Segregation of duties.** (a) A person who edited an invoice's supplier, number or amounts was not recorded and the checks did not run again, so they could approve their own edit. (b) An approver could write a coding rule directly, and then approve the invoices it coded. | **Fixed:** the figures the checks looked at can no longer be edited directly (a correction is a send-back); coding rules are written only by the system and the operator. The app offered neither. Database tests 130 and 100. |
| T1.6 | Medium | **Automatic re-checks overrode people.** (a) A send-back or a budget holder's rejection could silently return to "ready", reason erased, after a bank or Xero change. (b) A person's coding could be wiped or replaced. | **Fixed:** re-checks skip invoices a person returned; a person's coding is recorded as manual (confidence 100) and kept. Integration tests in `checks.int.test.ts`, database test 330. |
| T1.7 | Medium | **Duplicates that could be paid twice.** (a) An earlier copy read before its supplier was matched never met a later matched copy. (b) Only the 2,000 most recent invoices were compared. | **Fixed:** invoices are compared on both the matched supplier and the printed name; earlier invoices with the same number, or the same total within the date window, are looked up directly (indexed). Integration and unit tests. |

## End-to-end review: Tier 2 (reliability)

Fixed on branch `fix/review-tier2` with migration 0050 (`20261222000050_review_tier2.sql`). Database test 340,
integration tests (modules, intake, posting, extract), unit tests (checks, AI extraction, job durations).

| # | Finding | Status |
| --- | --- | --- |
| T2.1 | Keeping the Xero connection alive was held with accounts payable, so a suspension of more than a few weeks let the refresh token expire, and postings held to finish on reactivation then failed. | **Fixed:** organisation-level work. |
| T2.2 | Held jobs made the operator's "queue stuck" alert fire every hour while any organisation was suspended, hiding a real stall. | **Fixed:** the alert reads only work the worker could run (`ops_queue_backlog`). |
| T2.3 | Held jobs piled up (daily digests, syncs) and all ran at once on reactivation; accounts payable emails already in the outbox were still sent after a suspension. | **Fixed:** the scheduler queues accounts payable work only for organisations that have it; suspending suppresses queued accounts payable emails, and delivery refuses them too (staff invitations and password resets still go). |
| T2.4 | A job killed with its function was claimed again every 10 minutes for ever, never counting as failed: a slow document could be read and paid for repeatedly. | **Fixed:** a stale job that has used its attempts is stopped with a reason. |
| T2.5 | Worker time budgets did not fit the functions they ran in (an invoice read can take four minutes). | **Fixed:** a worker claims one job at a time and only kinds that can finish before its function is stopped (`lib/jobs/durations.ts`); the cron worker, Xero routes and decision pages now allow 300 seconds. |
| T2.6 | The health check stayed green while nothing ran: the heartbeat was written before any work, and the scheduling step could stop the route. | **Fixed:** the heartbeat is written after the jobs run; scheduling can no longer stop them. |
| T2.7 | An intake that failed after recording the file's hash left the invoice "received" for good, unseen by the safety sweep. | **Fixed:** intake is done only once the status moves on; the sweep includes such invoices; failed status writes retry. |
| T2.8 | A rejected or dropped file could never be sent again (flagged as a duplicate of itself). | **Fixed:** rejected and dropped invoices are not duplicates. |
| T2.9 | Posting an approved invoice with no currency crashed the job, which retried for hours and then said only "retries exhausted". | **Fixed:** it stops at once with a plain reason. |
| T2.10 | Multi-line invoices printed with VAT-inclusive prices were flagged "lines differ" by a penny or two of rounding. | **Fixed:** the same half-penny-per-line allowance as the VAT check; lines with no rate printed reconcile against the total. |
| T2.11 | When the stronger second AI read was interrupted, the paid first read was thrown away and paid for again on every retry. | **Fixed:** the first reading is kept and the invoice goes to review. |
| T2.12 | Removing a team member could block them from their other organisations if a lookup failed, and always said they were blocked. | **Fixed:** blocked only when certain, with a message that says what happened. |
| T2.13 | A retried upload could go ahead without its audit line. | **Fixed:** a retry (of the person's own upload only) writes the line if it is missing. |
| T2.14 | The hourly upload limit can be beaten by many uploads at the same instant. | **Accepted for now:** each upload is still counted, and the monthly AI spending cap bounds the cost; an atomic limit needs the upload moved into a database function. |

## End-to-end review: Tier 3

On branch `fix/review-tier2` with migration 0051 (`20261223000051_review_tier3.sql`).

| # | Finding | Status |
| --- | --- | --- |
| T3.1 | Metrics: "Posted without edits" counted only an event type the app never writes, so it read about 100% everywhere. | **Fixed:** counts real coding changes (`invoice.coding_changed`). |
| T3.2 | Metrics: "Due in the next 7 days" and "Posted without edits" were computed from at most 1,000 rows, silently; a failed query showed as zero. | **Fixed:** every matching invoice is read a page at a time; a failure shows a notice. |
| T3.3 | The printable audit trail (an accounts payable page) skipped the module check, and the guard test did not look outside the app frame. | **Fixed:** it checks the module; the guard test now covers every page outside the app frame. |
| T3.4 | Two admins removing or demoting each other at the same moment could leave an organisation with no admin. | **Fixed:** one team change at a time per organisation. Integration test: without the fix, the first round left no admin. |

## Known issues for the end-to-end review

### Slow queries on the signed-in path: the older row rules run once per row (found 10 December 2026)

Found while gating module entitlements (migration 0048) with the volume test. Measured on the local stack, at 500
invoices in one organisation, signed in as an admin with two-step verification (95th percentile of 20 runs, end to
end through the API):

| Query | Time |
| --- | --- |
| Audit trail, newest 100 entries | 450 to 455 ms |
| Count of invoices awaiting review | 307 to 340 ms |
| Every invoice line (counted) | 301 to 314 ms |
| Review queue, newest 50 invoices | 156 to 158 ms |

Inside the database alone, the audit-trail query took about 370 to 390 ms, and the awaiting-review count about
126 to 128 ms. **The cause is the older rules**, not the new module rule: `is_staff(tenant_id)` and
`can_view_invoice(tenant_id, ...)` are called for every row the query reads, before sorting and limiting, so the
time grows with the size of the organisation. Measured with the module rule removed (in a transaction, rolled
back): about 377 to 382 ms for the audit trail and about 126 ms for the count, the same within noise. The module
rule adds about 1 ms: it is evaluated once per query (database test 320 checks the plan).

**Why it matters:** not a security weakness (the rules are correct), but at a few thousand invoices these screens
would take seconds, and the volume gate (500 ms, `tasks/volume.task.ts`) would fail. The audit-trail query is at
90% of that limit today.

**Likely fix, for the review to confirm:** rewrite those rules in the same once-per-query form as the module rule
(for example `tenant_id in (select public.staff_tenants())`, with the budget holder's per-invoice check applied
only to budget holders), then tighten the volume gate back to 250 ms. The rules decide who sees what, so the
change needs the full isolation, role and two-step verification tests re-run.

## Still to do

- An independent penetration test before selling widely.
- The large end-to-end review (`/code-review ultra` and the rest) after the remaining builds.
