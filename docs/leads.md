# Walkthrough requests (leads)

Requests from the form on the public landing page. Marketing data, kept apart from tenant data.

## What is stored

Table `marketing.leads`:

| Column | Meaning |
| --- | --- |
| `email` | Work email the visitor gave |
| `erp` | Accounting system: Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365 or Other |
| `erp_other` | The system named, only when `erp` is Other (max 100 characters) |
| `comment` | Optional free text, shared with the optional phone number: when a phone number is given it is stored on the first line as `Phone: <number>` (max 30 characters), then the visitor's comment, 500 characters in all. If it says "Phone:", ring them to book the walkthrough. Untrusted free text (max 500 characters). Untrusted: read it, never paste it into a prompt or render it as HTML |
| `ip_hash` | HMAC-SHA256 of the visitor's IP with a server secret. The IP itself is never stored |
| `created_at` | When it arrived |

No cookies and no analytics are used on the page.

## Viewing them

Supabase dashboard, Table editor, schema `marketing`, table `leads`. The schema is not exposed through the API, so the dashboard (or the SQL editor) is the only way in. There is no email notification yet; check the table. To delete a lead, delete its row.

## Setup

- Apply migrations `20261209000035_marketing_leads.sql` and `20261212000038_marketing_leads_ready.sql` (`npm run db:push`).
- Set `MARKETING_LEAD_SECRET` (32 characters or more, random) wherever the site is deployed. Without it the form shows an error and stores nothing. Changing it invalidates open forms and makes old `ip_hash` values incomparable, which only resets the rate limit.

## Protections

- Honeypot field `website`: if filled, the request is answered as a success and nothing is stored.
- Signed timestamp: a submission under 3 seconds after the form was rendered, or over 2 hours, is refused.
- Rate limit: 5 requests per hour per IP hash, enforced in `public.marketing_submit_lead` under an advisory lock.
- Validation: the same code (`lib/marketing/lead.ts`) in the browser and on the server; the database repeats the limits as constraints.
- Access: row level security on, no policies, privileges revoked from `anon` and `authenticated`. Only `service_role` can run the insert function.
- Errors go to Sentry with the stage and database code only, never the email or comment.

## How the app reaches the table (and why `marketing` is not exposed)

The app never reads or writes `marketing.leads` through the Supabase API. It calls two functions in the `public`
schema, which is exposed: `marketing_submit_lead` (stores a request and applies the rate limit) and
`marketing_leads_ready` (the readiness probe). Both are `security definer`, so they reach the table inside the
database, and only `service_role` may run them.

So in each hosted project, **Settings > API > Exposed schemas must stay `public` and `graphql_public` only. Do not
add `marketing`.** Exposing it would put the table on the API for nothing (the privileges below would still refuse
`anon` and `authenticated`, but there is no reason to rely on that alone). `supabase/config.jsonc` matches, and a
test fails if `marketing` is ever added there or the app starts calling the table directly.

What keeps the table closed, tested in `supabase/tests/database/220_marketing_leads.test.sql`: `anon` and
`authenticated` have no usage on the schema and no select, insert, update or delete on the table; row level
security is on with no policies; neither can run either function; only `service_role` can.

## When the form says "Something went wrong"

The visitor only ever sees the generic message. The server logs say why, one line per request that stopped,
starting `[marketing-lead]`, with the stage:

| Stage | Logged as | Meaning |
| --- | --- | --- |
| `secret` | error | `MARKETING_LEAD_SECRET` is missing or shorter than 32 characters (the visitor sees "not available right now") |
| `client` | error | the database client could not be made (Supabase settings) |
| `database_insert` | error | `marketing_submit_lead` failed: the line has the database's `code`, `message` and `hint` |
| `timestamp` | warning | the signed timestamp was missing, forged, too fast or expired (`reason`) |
| `validation` | warning | which fields failed (`fields`, names only) |
| `rate_limit` | warning | 5 an hour from one network |
| `honeypot`, `read` | warning | a bot, or a body that could not be read |

Never logged: the email, accounting system, comment, IP address or its hash, or a database error's `details`
(Postgres quotes the failing row there). Anything email- or IP-shaped in a message is replaced.

Read them on staging with `npx vercel@68.6.0 logs --environment production` and look for `[marketing-lead]`.
Common `database_insert` codes:

- `PGRST202` "Could not find the function public.marketing_submit_lead": the migration is not applied, or the API's
  schema cache has not caught up. Check `npx supabase migration list`; then in the SQL editor run
  `notify pgrst, 'reload schema';`.
- `42501` permission denied: the server is not using the service role key (check `SUPABASE_SERVICE_ROLE_KEY`).
- `42P01` relation does not exist: migration 0035 is not applied.

## Health

`/api/health`, when the site is published (`MARKETING_PUBLISHED=true`), also runs `marketing_leads_ready`. If the
table or the insert function cannot be reached it answers 503 with `"failed": ["marketing leads"]` and logs
`[marketing] marketing leads unavailable: <code>: <message>`. The same line is logged once when a server starts (a
warning only: the app still starts).

## Retention

Delete leads after 24 months (`docs/compliance.md`). No job does this yet; run `delete from marketing.leads where created_at < now() - interval '24 months';` in the SQL editor until one exists.
