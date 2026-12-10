# Monitoring, alerts and backups (stage F)

What watches Clearpost, what tells you, and how to recover. Setup steps marked **(you)** are done in a provider's
dashboard; everything else is built.

## What is watched, and who is told

| What goes wrong | How it is noticed | Who is told |
| --- | --- | --- |
| The site or database is down | `/api/health` returns 503 | You, by the uptime monitor **(you, below)** |
| The scheduled worker stops running | `/api/health` names `worker` when the last scheduled run is older than expected (30 minutes in production, 26 hours on staging; `WORKER_STALE_MINUTES` overrides) | You, by the uptime monitor |
| Server errors | Sentry (EU region, scrubbed) | You, by Sentry's own alert emails **(you)** |
| Background jobs stopped after their last attempt | Checked on every scheduled worker run | You, by email (operator alert), and the organisation's admins on Settings > Errors |
| A Xero connection needs reconnecting | Same | You (operator alert) and that organisation's admins (stage D email) |
| AI spend at 80% of the overall or an organisation's 24-hour limit | Same | You (operator alert). At the limit, reading pauses; nothing is lost |
| Notification emails could not be sent | Same | You (operator alert) and admins on Settings > Errors |
| Work waiting in the queue longer than the schedule allows | Same | You (operator alert) |
| Everything, once a day | The morning summary, from 07:00 London | You: invoices received and posted, posting failures, emails in and dropped, AI spend, stopped jobs, queue, Xero connections |

Operator alerts carry counts and organisation names only, never invoice contents or people's details. Each is
sent once (`ops_alerts`); a new occurrence sends a new one. Without email sending configured they are written to
the server log instead (`[ops] ...`). Code: `modules/ops/alerts.ts`, `lib/ops/heartbeat.ts`, run from
`app/api/worker/route.ts`.

## Setup (you)

1. **Operator address.** Run `npm run vercel:env:email` (it now also asks for `OPERATOR_ALERT_EMAIL`). Until
   Postmark approves the account, use an address on your own domain. Required in production.
2. **Uptime monitor.** Any external monitor works; Better Stack and UptimeRobot have free plans. Monitor
   `https://<your site>/api/health`, every 5 minutes (1 minute in production if the plan allows), alert when the
   status is not 200, by email and phone notification. It also catches a stopped worker, because health reports it.
3. **Sentry alerts.** In Sentry, create an alert rule: a new issue, or more than 10 events in an hour, emails you.
4. **Status page (optional).** Your uptime monitor can publish one for clients.

## Backups

| What | How it is protected | Notes |
| --- | --- | --- |
| The database (everything except files) | Supabase daily backups, kept 7 days, on the Pro plan **(production)**. Point-in-time recovery is an optional add-on | The free plan has no downloadable backups: staging is fake data and can be rebuilt |
| Invoice files | **Not** in database backups (Supabase backs up the database, not storage objects). Decision: no separate file backup | Files are kept only until 7 days after posting or rejection, and Xero keeps a copy attached to every posted bill. A lost file for an invoice not yet posted is re-sent or re-uploaded by the client |
| Code and migrations | GitHub | Every database change is a numbered migration file |
| Settings and secrets | Vercel environment variables | Keep your own record of which variables exist (not their values); secrets can be regenerated |

## Restore drill (before the first client, then twice a year)

1. In the production Supabase project, **Database > Backups**, choose a recent backup and **Restore to a new
   project** (Pro). Never restore over production for a drill.
2. In that new project, copy its URL and secret key into your own terminal, not into a file, and run:
   ```powershell
   $env:CHECK_SUPABASE_URL = "https://<new ref>.supabase.co"
   $env:CHECK_SUPABASE_SERVICE_ROLE_KEY = "<the new project's secret key>"
   $env:CHECK_CONFIRM_REF = "<new ref>"
   npm run ops:check-database
   ```
   It reports the row counts, the newest audit line (how recent the restore point is), and confirms the audit
   trail is still append-only and the operations tables and storage bucket exist. It changes nothing.
3. Write down the date, the backup used, how long the restore took, and the check's output. Then delete the new
   project.

For a real recovery, the same restore applies, then point production's `NEXT_PUBLIC_SUPABASE_URL` and keys at the
restored project (or restore in place, which Supabase support can advise on), redeploy, and check `/api/health`.
