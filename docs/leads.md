# Walkthrough requests (leads)

Requests from the form on the public landing page. Marketing data, kept apart from tenant data.

## What is stored

Table `marketing.leads`:

| Column | Meaning |
| --- | --- |
| `email` | Work email the visitor gave |
| `erp` | Accounting system: Xero, Sage, QuickBooks, NetSuite, Microsoft Dynamics 365 or Other |
| `erp_other` | The system named, only when `erp` is Other (max 100 characters) |
| `comment` | Optional free text (max 500 characters). Untrusted: read it, never paste it into a prompt or render it as HTML |
| `ip_hash` | HMAC-SHA256 of the visitor's IP with a server secret. The IP itself is never stored |
| `created_at` | When it arrived |

No cookies and no analytics are used on the page.

## Viewing them

Supabase dashboard, Table editor, schema `marketing`, table `leads`. The schema is not exposed through the API, so the dashboard (or the SQL editor) is the only way in. There is no email notification yet; check the table. To delete a lead, delete its row.

## Setup

- Apply migration `20261209000035_marketing_leads.sql` (`npm run db:push`).
- Set `MARKETING_LEAD_SECRET` (32 characters or more, random) wherever the site is deployed. Without it the form shows an error and stores nothing. Changing it invalidates open forms and makes old `ip_hash` values incomparable, which only resets the rate limit.

## Protections

- Honeypot field `website`: if filled, the request is answered as a success and nothing is stored.
- Signed timestamp: a submission under 3 seconds after the form was rendered, or over 2 hours, is refused.
- Rate limit: 5 requests per hour per IP hash, enforced in `public.marketing_submit_lead` under an advisory lock.
- Validation: the same code (`lib/marketing/lead.ts`) in the browser and on the server; the database repeats the limits as constraints.
- Access: row level security on, no policies, privileges revoked from `anon` and `authenticated`. Only `service_role` can run the insert function.
- Errors go to Sentry without the email or comment.

## Retention

Delete leads after 24 months (`docs/compliance.md`). No job does this yet; run `delete from marketing.leads where created_at < now() - interval '24 months';` in the SQL editor until one exists.
