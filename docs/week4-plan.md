# Week 4 plan: pilot-ready

**Status: draft for the founder's approval (2026-12-02). Nothing here is built until it is approved.**

Goal (brief, section 9): ready to run a 30-day pilot on a real client's Xero. Built in stages, with a report
after each, and the same rules as before:
- The founder pushes migrations.
- No `.env` files are read.
- Nothing is posted to a real organisation until the per-tenant switch (stage A) is turned on by the founder
  for that client.

## Where Week 3 ended

Built and tested:
- **Approval:** segregation of duties, assigned approver, override, hold.
- **Posting:** draft bills and credit notes with the document attached. A bill is found before one is
  created (by Reference, confirmed live), and nothing is created when the match is ambiguous. Plus failure
  reasons, Retry, the Failed tab and an admin Errors page.
- **Bank verification**, and suppliers' bank details read from Xero (strict reading, ranking, change
  warning, acknowledgement, re-checks).
- **Live Demo Company checks** for posting and for bank details, both passed.

Carried into this plan (not built in Week 3):
- the file retention job;
- Sentry;
- basic metrics;
- the Week 3 gate run (one forwarded email, through to a draft bill, in one go);
- the per-tenant live posting switch (decision 11);
- the inbound-email alert on Home;
- replying to senders.

Department approval (phase 2) is now built first: docs/department-approval-plan.md.

## Order (changed by the founder, 2026-12-02)

1. **Department approver portal (phase 2)**: docs/department-approval-plan.md, approved separately first.
2. Stages A to D below. Stage D switches the email sending interface (built in phase 2 with a local outbox)
   to real sending.
3. Stage E.
4. **The chatbot**: plan to come (question 17).
5. Stages F to J, so that monitoring, offboarding, the security review, the runbook and the paperwork cover
   everything above.

## Stages

### A. Week 3 carry-over (first, because the gate depends on it)
1. **Retention job.** Deletes stored invoice files `retention_days` after an invoice is posted or rejected
   (per-tenant setting, default 7). Keeps extracted fields and the audit trail. It is audited, and safe to
   repeat.
2. **Per-tenant live posting switch,** replacing `XERO_ALLOW_LIVE_POSTING`:
   - an operator-only flag on the tenant, set by the founder;
   - audited;
   - checked again before every post;
   - the demo-company check still applies to every other tenant.

   `XERO_POSTING_ENABLED` stays as the server-wide master switch.
3. **Sentry** (EU region, personal data sending off, no document content, Xero's text excluded), with a
   scrubber tested so that invoice contents, bank details and tokens never leave. Needs the DSN from you.
4. **Metrics page** (admins): invoices processed, auto-ready rate, failures, and AI cost per invoice for the
   period.
5. **Week 3 gate run.** The recorded Postmark payload goes in as a forwarded email and comes out as a draft
   bill with the PDF in the Demo Company, with the full audit trail. Re-running every job creates no second
   bill. Done with you watching.

**Stage A as built (2026-12-02).**
- Retention: `modules/ap/pipeline/retention.ts`, scheduled daily per tenant (`invoice.retention`). Dry run by
  default; `RETENTION_MODE=delete` to delete. Counted from `posted_at` or the latest AP rejection. Kept, with a
  reason: pending department request, no time to count from, a path that is not the invoice's own. Each
  deletion: storage removed, `file_path` cleared, `file_deleted_at` set (users can never set it), audited.
- Live posting switch: `tenants.live_posting_enabled` + `set_live_posting()` (service role only, audited as
  `tenant.live_posting_changed` with operator and reason). `npm run operator:live-posting -- --tenant <slug>
  --status|--on|--off --operator "<name>" --reason "<why>" [--local]`. Effective only when `NODE_ENV=production`.
- Sentry: `instrumentation.ts` + `lib/observability`. Server only (browser errors deferred). `SENTRY_DSN` must be
  an https `*.de.sentry.io` DSN or Sentry stays off. No tracing, no replay, no breadcrumbs, no default
  integrations, every `dataCollection` switch off; `beforeSend` rebuilds each event from an allow-list.
- Metrics: `/settings/metrics` (admins), per calendar month.
- Gate run: `npm run gate:week3` (`tests/live/gateRun.live.ts`); passed on 2026-12-02 in one run, report in
  `test-results/gate-run/report.json`.

### B. Production environments
- **A separate production Supabase project** in London (`eu-west-2`):
  - migrations applied by you, from a clean history;
  - no seed data;
  - its own keys;
  - email confirmation and two-step verification on;
  - Supabase's security advisor checked clean.
- **A Vercel production project** in `lhr1` on your domain:
  - its own environment variables, set by you, with new encryption, bank-hash and cron secrets (never shared
    with development);
  - preview deployments pointed at a staging database, never production.
- **A separate production Xero app,** with the production redirect URI, so development connections never
  count against the pilot's.
- **A runbook section for releases:** order of migration push and deploy, and how to roll back.
- **Health endpoint** for uptime checks (no data in the response).

**Stage B as built (2026-12-02; code only, nothing deployed).** The founder stays on the free plans until a pilot
client's real data goes in, so staging is the first target; production is built for but refused until the paid
plans are in place. Dashboard steps: docs/deployment-checklist.md. Releases and rollback: docs/runbook.md.
- Environments: CLEARPOST_ENV (staging | production; unset on a developer machine), lib/env/appEnv.ts. NODE_ENV
  is production on every deployment, so it no longer decides anything that differs between them: live posting
  needs CLEARPOST_ENV=production (staging never posts to a real organisation); outside production only a Xero
  demo company can be connected (checked with Xero at connection time); staging shows a "fake data only" bar.
- Deployment guard: lib/env/deployConfig.ts, run as the first step of every Vercel build (vercel.ts
  buildCommand -> scripts/deploy-guard.mts) and again when a server starts (instrumentation.ts). Names only,
  never values. Production also needs CLEARPOST_PLAN=paid and the worker every ten minutes; staging can never
  point at the production Supabase project (CLEARPOST_PRODUCTION_SUPABASE_REF); previews can never be production.
- Cron: vercel.ts replaces vercel.json; the worker schedule is a literal in vercel.ts (Vercel rejected one computed from a variable; daily
  at 06:00 UTC, the Hobby limit). Region lhr1.
- Security headers: nonce-based Content Security Policy on every page (proxy.ts; pages now render per request),
  HSTS on deployments, nosniff, SAMEORIGIN framing, strict referrer policy, permissions policy.
- Health: /api/health, public, {"status":"ok"} or 503 naming only "settings" or "database".

### C. Live email intake (once you have a domain and mailbox)
- **Postmark inbound,** with the addresses on your domain (for example `invoices+<token>@in.<domain>`).
  - MX records for the inbound subdomain (DNS set by you), basic auth on the webhook, and your mailbox's
    forwarding rule to the tenant address.
  - Tested with real forwards from Gmail and Outlook: attachments, inline images, forwarded messages,
    oversize messages.
- **Confirm from a real message** the header names for SPF and DKIM results. Until then the design only
  assumes them.
- **The Home alert** for messages that could not be fully read.
- **Optional: reply to the sender** when nothing could be read. Only for a valid tenant address, once per
  message, and only when SPF and DKIM pass. Needs outbound sending (stage D).

### D. Approval notification emails
- **Uses the sending interface and outbox built in phase 2.** This stage adds the Postmark transport, and the
  Supabase invitation emails switch to custom SMTP.
- **Outbound through Postmark's transactional stream** from a verified sending domain (SPF, DKIM and DMARC
  set by you).
- **Proposed events:**
  - assigned to you;
  - a daily digest of invoices waiting for approval;
  - posting failed (admins and approvers);
  - Xero needs reconnecting (admins);
  - a bank change in Xero waiting for acknowledgement (admins).
- **Content:** supplier name, invoice number, amount and a link. Never bank details, document content or
  Xero's error text. Questions 4 and 5.
- **Per-user preferences.** Every sent email is recorded (type, recipient user, time), never its body.
  Sending failures are retried and visible on the Errors page.

### E. Pilot readiness in the product (brief, Week 4)
- **Onboarding checklist** in the app: connect Xero, set the forwarding rule, set approvers, enrol two-step
  verification.
- **Per-tenant settings page** (admins): retention days and the ready confidence threshold. An approval
  threshold is not built (decision 2: single approver).
- **Every screen checked** for loading, empty and error states against the design.
- **Demo tenant** with seeded synthetic data for sales demos (question 11).
- **500 synthetic invoices:** fixture mode for performance and queue behaviour (free). A live sample under a
  hard cap for cost per invoice (question 14).

### F. Backups and monitoring
- **Backups.** Supabase daily backups or point-in-time recovery (plan-dependent, question 7).
  - Database backups do not include stored files. Decide whether files need their own backup, given they
    are deleted after 7 days anyway.
  - A restore drill into a scratch project, written up.
- **Monitoring:**
  - Sentry for errors;
  - an uptime check on the health endpoint;
  - a worker heartbeat (alert if no job has run for 30 minutes);
  - alerts for dead jobs, Xero connections needing reconnection, and AI spend near the cap;
  - all sent to you (question 8).
- **A daily operator summary email:** queue depth, failures and spend, counts only.

### G. Client offboarding procedure
- **The steps, as a runbook and a tested operator script:**
  1. stop intake (disable the tenant's address);
  2. disconnect Xero (revoke the grant, delete the tokens);
  3. export for the client (question 10);
  4. after the agreed period, delete the tenant's data, files included.
- **The audit trail is append-only by design,** so deletion needs an operator-only purge (service role,
  outside the app) that records the purge itself in an operator log kept apart from the tenant. Tested on a
  synthetic tenant.
- **Copies held by providers** (Postmark's inbound retention, Anthropic's retention, backups) are listed with
  how long they remain.

### H. Final security review (brief, section 7, plus)
Every requirement in section 7 checked against the code and tests, with a written report. Also:
- the public endpoints' rate limits and webhook authentication;
- security headers (CSP, HSTS, frame ancestors);
- dependency audit;
- a search of the code for logging of anything sensitive;
- a key rotation drill (encryption keys and bank-hash key);
- session and two-step settings in production;
- who has operator access;
- the Supabase advisor;
- the open items listed under "Known limits" below.

Anything found is fixed before the gate, or listed for your decision.

### I. Operator runbook (brief)
- onboard a client;
- investigate a failed invoice;
- revoke a connection;
- turn live posting on or off for a tenant;
- rotate keys;
- restore a backup;
- offboard a client;
- respond to a suspected breach (who to tell, by when).

### J. Paperwork you need before a pilot (you own these; I draft from what the software does)
I can draft from the facts in docs/compliance.md. A qualified person should review them before use.
- **Data processing agreement** with the client: instructions, confidentiality, security measures,
  sub-processors, assistance, breach notice, deletion or return at the end.
- **Sub-processor list:**
  - Anthropic (US, reading invoices);
  - Supabase (London, database and files);
  - Vercel (hosting);
  - Postmark (US, email);
  - Sentry (EU, errors).

  Xero is the client's own system, not our sub-processor. Plus how clients are told of changes.
- **Privacy policy** for the app's users, and wording clients can reuse for their suppliers.
- **Security measures statement** for the DPA.
- **Records:** the record of processing activities and a DPIA screening.
- **The provider checks** in docs/compliance.md section 4 (each provider's DPA, retention and regions),
  recorded.
- **Pilot agreement** terms: scope, fees, duration, the client's own review of every bill before
  authorising it in Xero.

## Week 4 gate

Ready to run a 30-day pilot on a real client's Xero:
- production running on your domain, with backups and monitoring in place;
- the Week 3 gate run passed;
- live email intake tested with real forwards;
- notifications working;
- the security review written up with nothing open that you have not accepted;
- the runbook and offboarding script tested;
- the paperwork ready for the client.

## Known limits to decide on or accept

- **IBANs versus sort codes.** An invoice printing a UK IBAN does not match the same account held in Xero as
  sort code and account number (and the other way round), so it flags. That is fail safe, but noisy for
  suppliers who print IBANs. GB IBANs could be compared as sort code and account number.
- **Acknowledging a Xero bank change** does not stop that admin approving the invoice (a bank verification
  does). Should it?
- **Bank details on the Url.** Xero's acceptance of the bill Url with a production https address is not
  confirmed yet (stage A, gate run).
- **Re-checks reset ready invoices** to needs review while the checks run again (seconds). An approver
  mid-review would see the status change.

## Questions for you

1. **Domain and DNS.** Which domain, who hosts its DNS, and can I give you the exact records to add (MX for
   inbound, SPF/DKIM/DMARC for sending)?
2. **Intake.** A Postmark inbound address on your domain that clients' mailboxes forward to (recommended),
   or something else? Is a Postmark account (US) acceptable, given the transfer?
3. **Plans.**
   - Vercel Pro? Its 10-minute cron needs it, as Hobby runs crons once a day.
   - Supabase Pro? Daily backups, plus point-in-time recovery as an add-on, yes or no?
4. **Notifications.** Which of the proposed events, immediate or daily digest, and is a supplier name,
   invoice number and amount acceptable in an email?
5. **Sending domain.** Notifications from which address (for example `notifications@<domain>`)?
6. **Xero app for production.** Agree a separate production Xero app (recommended)?
7. **Backups.** How long to keep backups, and do stored files need their own backup given the 7-day
   retention?
8. **Alerts.** Where should operator alerts go: email only, or also a phone notification service?
9. **Sentry.** Will you create the account (EU region) and give me the DSN?
10. **Offboarding.**
    - What does a client get on exit: a CSV of invoices and the audit trail, plus the documents still held?
    - How long after the end of contract do we keep their data before deleting it?
11. **Demo tenant.** In production (marked as a sample, never connected to a real Xero), or only in a
    separate demo deployment?
12. **Paperwork.**
    - Will a solicitor review the drafts, or will you use a recognised template?
    - What company name and registered address go on them?
    - Is the ICO data protection fee paid?
13. **Production AI limits.** Daily spend caps for production (overall and per tenant), and the same models
    as now?
14. **Cost test.** May the 500-invoice test run a live sample (for example 50 invoices) under a cap you set,
    with the rest in fixture mode?
15. **Pilot client.** Is there one in view? Their monthly invoice volume and Xero plan affect rate limits and
    the cost estimate.
16. **Known limits.** Should GB IBANs match sort code and account? Should acknowledging a Xero bank change
    stop that admin approving the invoice?
17. **The chatbot.** There is no specification for it in the brief or the docs. What should it do, for whom
    (AP staff, budget holders, clients' admins), what data may it read, and may it act or only answer? I will
    plan it in its own document when we reach it.
