# Runbook

Operational procedures. Setting up the environments is in `docs/deployment-checklist.md`.

## Releases

Clearpost has two deployed environments, each its own Vercel project and Supabase project:

- **staging:** fake data only.
- **production:** real clients, from the pilot.

Both deploy the `main` branch of this repository. A push to `main` deploys **both**, so a change reaches
staging and production at the same time. Migrations are never applied automatically: you push them yourself.

### The order, for every release

1. **Locally:** every suite passes (`npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int`,
   `npm run db:test`, `npm run test:e2e`), and the change is committed.
2. **If it has migrations, push them to staging first.**
   ```
   npx supabase link --project-ref <staging ref>
   npm run db:push
   ```
   - Read the dry run before confirming.
   - Every migration must work with **both** the old and the new code. Add before you use; remove only once
     no deployed code uses it. The old code keeps running until the deploy finishes.
3. **Push to `main`.** Both projects build.
   - Each build runs the deployment guard first. A refused build changes nothing: the previous deployment stays
     live.
4. **Check staging:**
   - `<staging>/api/health` returns `{"status":"ok"}`;
   - sign in;
   - the screens the change touched work.
5. **If it has migrations, push them to production** (after the staging check):
   ```
   npx supabase link --project-ref <production ref>
   npm run db:push
   ```
6. **Check production:** `/api/health`, and sign in.

To stop production picking up a push before staging is checked, turn off automatic production deploys in the
production project (**Settings > Git**). Then promote the staging-checked commit by hand with **Deployments >
Promote**.

### Rolling back

- **Code:** in the Vercel project, open **Deployments**, choose the last good deployment, and use **Instant
  Rollback** (or **Promote to Production**). It takes seconds, and needs no build.
- **A migration:** there is no automatic down-migration.
  1. Write a new migration that reverses it, test it locally (`supabase db reset`), and push it as in step 2.
  2. Because migrations are written to work with both the old and new code (step 2), rolling back the code
     alone is normally enough while the fix is prepared.
- **Data (production only):**
  - 🔴 Supabase Pro keeps daily backups for 7 days. Restoring one replaces the **whole** database with that
    day's copy.
  - 🔴 Point-in-time recovery, if enabled, restores to any second in its window.
  - Either way, tell the affected clients what changed between the backup and the restore.

### If a deploy is refused

The build log says `DEPLOY REFUSED` and lists the settings to fix, **by name only**. Fix them in that
project's **Settings > Environment Variables**, then **Redeploy**. A running server whose settings later
become invalid refuses to start: its log lists the same names, prefixed `[config]`.

### Settings that only an operator changes

- **Live posting to a real Xero organisation**, per tenant:
  `npm run operator:live-posting -- --tenant <slug> --status|--on|--off --operator "<name>" --reason "<why>"`.
  - It needs that environment's Supabase URL and secret key in your terminal's environment, never in a file
    in the repository.
  - It only has effect in production.
- **File retention:** `RETENTION_MODE` (`dry-run`, then `delete`), in the production project's variables.

## Email intake (stage C)

Design and rules: `docs/inbound-email.md`. Setup: `docs/deployment-checklist.md`, Part 7.

- **Where to look.** Each client's admins see the last 25 emails and their outcomes under **Settings > Email
  intake**; every email is in the audit trail (`email.*` events, no invoice). Dropped emails (too large, too many
  files, hourly limit) also raise an alert on the review queue until acknowledged. Emails for no client are only
  a server log line: `[inbound] email not delivered to any organisation: <reason>` (never an address).
- **Postmark shows failed deliveries.** 403: the webhook password in Postmark and in Vercel differ. 503: email
  intake is not configured on that deployment. 413 or "payload too large": the message was over Vercel's 4.5 MB
  body limit; ask the sender to upload the file in Clearpost. 500: our error; Postmark retries (1 minute to 6
  hours) and the retry resumes safely; look at the logs.
- **Changing the webhook password** (for example if it leaked): make a new one (Part 7.4), run
  `npm run vercel:env:inbound`, redeploy, then update the URL in Postmark. Deliveries in between get 403 and are
  not retried, so do it quickly and check Postmark's activity for anything to resend.
- **A client's address leaked or is attracting spam.** The hourly limit (`INBOUND_LIMIT_PER_ADDRESS_PER_HOUR`,
  default 30) caps the damage. Their admin presses **Get a new address** under Settings > Email intake (audited);
  the old address stops delivering at once, and they update their forwarding.
- **Emails Postmark could not deliver** (over the size limit, or our webhook kept failing) are picked up on each
  scheduled worker run from Postmark's API and shown to the client as "Error" in Recent emails, with an alert on
  the review queue (`lib/inbound/reconcile.ts`; needs `EMAIL_TRANSPORT=postmark` and the server token).
- **Forwarded as an attachment:** an attached email (.eml) is opened and its PDF, PNG or JPEG attachments read with
  the same rules (`lib/inbound/mime.ts`). An Outlook item (.msg) is not read; the reason tells the sender to use
  Forward or Redirect.
- **Stopping intake for a client** (offboarding): `npm run ops:offboard` with `OFFBOARD_STEP=stop`; see `docs/offboarding.md`.
- **Retention:** sender addresses on the inbound log are cleared after 30 days and Gmail confirmation codes
  deleted after 7, by the daily retention job (whatever `RETENTION_MODE` says; it removes no invoice and no audit
  line).


## Notification emails (stage D)

Design: `docs/notifications.md`. Setup: `docs/deployment-checklist.md`, Part 8.

- **Emails not arriving.** Check **Settings > Errors > Emails that could not be sent** (our reason and Postmark's
  error code), then Postmark's **Activity** for the message. 412: the account is still waiting for approval.
  406: Postmark suppressed the recipient after a bounce or spam complaint; reactivate them in Postmark if
  appropriate. A token error: rerun `npm run vercel:env:email` and redeploy.
- **Postmark down.** Deliveries retry with backoff and are marked failed after the last attempt; nothing else is
  affected (decisions and postings never wait for an email).
- **Turning sending off quickly.** Set `EMAIL_TRANSPORT=outbox` and redeploy: emails are then recorded and not sent.
- **Reserved test addresses** (`@example.com`, `.test`) are never sent to; they show as suppressed in the outbox.

## Demo organisation (stage E)

A sample organisation for sales demos: the evaluation world's suppliers, chart of accounts and tax rates, and
about a dozen synthetic invoices read and checked by the real pipeline in fixture mode (no AI call, no cost), in
every state (ready, needs review, flagged, posted). It is marked as sample data, never has a Xero connection,
and its sample invoices carry no bank details. Run it from your own terminal, with the target's values set there
only (never in a file):

```powershell
$env:DEMO_SUPABASE_URL = "https://<ref>.supabase.co"
$env:DEMO_SUPABASE_SERVICE_ROLE_KEY = "<that project's secret key>"
$env:DEMO_ADMIN_EMAIL = "<an existing user, who becomes its admin>"
$env:DEMO_CONFIRM_REF = "<the same ref again>"
npm run demo:seed
```

Optional: `DEMO_SLUG` (default `demo-sample`; it refuses a slug that exists) and `DEMO_NAME`. Whether the demo
lives in production or only on staging is still your decision (week 4 plan, question 11).

## Review test organisation (end-to-end review)

`npm run staging:review-org` (`tasks/stagingReviewOrg.task.ts`) creates **Review Test Ltd (fake)** (slug
`review-test-org`) on staging: the sample invoices of the demo organisation and four test accounts, one per role
(admin, approver, viewer, budget holder, all `clearpost.review.*@example.com`), each with a random password and
two-step verification already set up. Set `REVIEW_SUPABASE_URL`, `REVIEW_SUPABASE_SERVICE_ROLE_KEY`,
`REVIEW_SUPABASE_ANON_KEY` and `REVIEW_CONFIRM_REF` (the staging ref again) in your own terminal. Only the
staging project or the local stack is accepted; it refuses if any of it already exists. Passwords and two-step
keys go to `test-accounts/staging-review.local.json` (git-ignored, never printed). No Xero, email or AI.

To remove it: `npm run ops:offboard` with `OFFBOARD_SLUG=review-test-org`, first `OFFBOARD_STEP=stop`, then
`OFFBOARD_STEP=purge` with `OFFBOARD_MIN_DAYS=0` and `OFFBOARD_DELETE_USERS=yes`.

## Volume test (stage E)

`npm run test:volume` (local stack only): 500 synthetic invoices at once through intake, reading (fixture mode) and
the checks, timed. It writes `docs/volume-test.md`. `VOLUME_COUNT` changes the size.

## Monitoring, alerts and backups (stage F)

`docs/monitoring.md`: what is watched (health check with the worker heartbeat, Sentry, operator alert emails and
the daily summary), the uptime monitor to set up, backups, and the restore drill (`npm run ops:check-database`).

## Onboarding a client

1. **Create the organisation** (Supabase SQL editor, production project): a `tenants` row with its name and slug.
2. **Grant its modules.** Nothing is granted by default: an organisation with no entitlement has no module and its
   people see "No modules switched on". With the server key in your own terminal, set `ENTITLEMENT_SUPABASE_URL`,
   `ENTITLEMENT_SUPABASE_SERVICE_ROLE_KEY`, `ENTITLEMENT_CONFIRM_REF`, `ENTITLEMENT_SLUG` and
   `ENTITLEMENT_CONFIRM_SLUG`, then `ENTITLEMENT_STATUS=active`, `ENTITLEMENT_OPERATOR=<your name>` and
   `ENTITLEMENT_REASON=<for example: Pilot agreement signed 12 Jan 2027>` (their admins see the reason), and
   optionally `ENTITLEMENT_ENDS_ON` for a trial, and run `npm run ops:entitlement`. Run it without a status to check.
   Audited. Details: `docs/module-entitlements.md`.
3. **Add the first admin** (a `memberships` row for their account); they invite the rest of their team under
   Settings > Team.
4. They connect Xero (Demo Company outside production) and follow the getting-started checklist.

`npm run demo:seed` and `npm run staging:review-org` grant accounts payable to the organisations they create, the
same way (`operator_set_entitlement`, audited).

## Offboarding a client (stage G)

`docs/offboarding.md`: stop, export, purge, with `npm run ops:offboard`.

