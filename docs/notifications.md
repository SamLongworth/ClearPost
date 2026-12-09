# Notification emails (stage D)

Built and tested with a fake Postmark; nothing in the code or tests calls Postmark. Live sending starts when
`EMAIL_TRANSPORT=postmark` is set with a server token (`docs/deployment-checklist.md`, Part 8).

## What is sent, to whom

| Email | When | To | Optional |
| --- | --- | --- | --- |
| Approval requested / cancelled | A department approval request is sent or withdrawn | The budget holder | No |
| Approval decided | A budget holder approves or rejects | The person who asked | No |
| Budget holder invitation | An admin invites a budget holder | The invitee | No |
| Team invitation | An admin invites an admin, approver or viewer (Settings > Team) | The invitee | No |
| Password reset | Someone asks on the sign-in page (at most three an hour per address) | That address, if it has an account | No |
| Assigned to you | Someone else assigns an invoice to you | The assignee (admin or approver) | Yes |
| Posting to Xero failed | An approved invoice could not be posted | Admins and approvers | Yes |
| Daily digest | Each morning when the worker runs (06:00 UTC on staging), only if something is waiting | Admins and approvers | Yes |
| Reconnect Xero | The Xero connection needs re-authorising (at most once a day) | Admins | Yes |
| Bank details changed in Xero | A supplier's bank details change in Xero | Admins | Yes |

Each person turns the optional ones on or off under **Settings > Notifications** (`notification_preferences`;
no row means on; row-level security: their own rows only, with two-step verification).

## What an email can contain

Fixed plain-text templates (`lib/email/templates.ts`), each refusing any field it does not expect:
- invoice emails: the invoice number, the supplier's name and one link to the invoice;
- the digest: the organisation's name and two counts;
- Xero emails: the organisation's name, and for a bank change the supplier's name.

Never amounts, bank details, document content, Xero's error text or attachments. Links only open a Clearpost
page (an invoice, the review queue, suppliers or the Xero connection page) and need a signed-in session with
two-step verification. Postmark's open and link tracking are off, so links arrive exactly as built.

## How it is sent

1. An event queues a `notify.send` job (once per event key). The job picks the recipients and records each
   email in `email_outbox` with a dedupe key (event and recipient), so a repeated job sends nothing new.
2. With `EMAIL_TRANSPORT=postmark` each recorded email gets an `email.deliver` job, which calls Postmark's API
   on the transactional stream. On success the body and link are cleared: only the type, recipient, time and
   Postmark's message id are kept.
3. A Postmark outage or rate limit is retried with backoff; a bad address, a recipient Postmark has suppressed
   (bounce or spam complaint), or a rejected token marks the email failed straight away. Failed emails, with
   our own reason and Postmark's error code only, are listed under **Settings > Errors**.
4. Reserved test addresses (`example.com`, `.test`, `.invalid`, ...) are recorded as "suppressed" and never
   sent, so seed data and the fake staging approver can never cause a bounce.
5. Until Postmark approves the account, it only delivers to addresses on your own domain; others fail with
   "The Postmark account is waiting for approval".

## Sign-in emails

Invitations (team and budget holders) and password resets are sent by Clearpost itself, through the same
outbox and Postmark, with one-time links that only work when the person presses the button on the page. Supabase
sends no email of its own in normal use. Pointing Supabase at Postmark's SMTP (checklist Part 8.3) is still worth
doing, so any email Supabase does send (for example an email-address change) comes from your domain.

## Not built yet
- An operator summary email and alerts to you (stage F, monitoring).
- The walkthrough-request alert on the marketing site (`lib/marketing/leadAlert.ts`): it can now be wired to
  this transport; that belongs to the landing-page work.
