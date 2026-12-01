# Inbound email (Postmark): design notes

Built last in Week 2, against recorded sample payloads and tests only. Nothing else in Week 2 depends on it. Postmark is not set up yet.

## Status (Week 2, Day 5): built and tested against a recorded sample payload

| Piece | Where |
| --- | --- |
| Portable core: Basic Auth; tenant token from `MailboxHash`, the To list or the original recipient; size limits; the same file rules as uploads; idempotent invoice ids from the message id and attachment number | `lib/inbound/handler.ts` |
| Supabase dependencies (service role): store the file, create the invoice (`source = email`), record the message, queue intake | `lib/inbound/supabaseDeps.ts` |
| Next.js adapter, starting the worker after the response | `app/api/intake/postmark/route.ts` (the proxy lets it through; it authenticates itself) |
| Alerts for emails that could not be fully read, on the review queue until an admin or approver acknowledges them | `modules/ap/components/InboundAlerts.tsx` |
| Synthetic sample in Postmark's documented webhook shape | `tests/fixtures/postmark/inbound-invoice.json` |
| Tests | `tests/unit/inbound.test.ts`, `tests/integration/inbound.int.test.ts` |

Not built yet, because they need a real Postmark account:
- replying to the sender about an oversized attachment;
- the reconciliation job for messages rejected before they reach us;
- checking SPF and DKIM header names against a real payload.

The alert also needs adding to Home.

## Confirmed from Postmark's and Vercel's documentation (checked 2026-12-01)

| Question | Answer | Source |
| --- | --- | --- |
| Maximum inbound size | 35 MB. Postmark's docs describe it both as the whole message and as the combined attachment size. | [Parse an email](https://postmarkapp.com/developer/user-guide/inbound/parse-an-email), Postmark support article |
| How attachments arrive | Inside the webhook JSON as base64 (`Attachments[].Name`, `Content`, `ContentType`, `ContentLength`). Base64 adds about a third. | [Inbound webhook](https://postmarkapp.com/developer/webhooks/inbound-webhook) |
| Request signing | **None.** "Postmark does not currently support HMAC webhook signature verification." | [Webhooks overview](https://postmarkapp.com/developer/webhooks/webhooks-overview) |
| Ways to secure the webhook | HTTP Basic Auth in the URL (`https://user:pass@host/path`, HTTPS recommended) and an IP allowlist (ranges on Postmark's "IPs for firewalls" page; the origin IP can change between attempts). | same |
| Plus addressing | `user+12345@...` arrives with `MailboxHash` = `12345`, at the top level and on each address. | Inbound webhook page |
| Retries | Anything other than 200 is retried up to 10 times (1, 5, 10, 10, 10, 15, 30, 60, 120 and 360 minutes). A 403 stops retries. After the last retry the message shows as "Inbound Error" in Postmark. | Inbound webhook page |
| Recovering a failed message | `GET /messages/inbound/{id}/details` and `PUT /messages/inbound/{id}/retry`, with the `X-Postmark-Server-Token` header. | [Messages API](https://postmarkapp.com/developer/api/messages-api) |
| Vercel request body limit | 4.5 MB by default; exceeding it returns `413 FUNCTION_PAYLOAD_TOO_LARGE`. A beta raises it to 20 MiB for Node.js on fluid compute with a Performance memory setting and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. | [Vercel limits](https://vercel.com/docs/functions/limitations) |

Not found in the docs: what Postmark does with a message over its own 35 MB limit (bounce to the sender or reject). Check when the account exists.

## What follows for the design

1. **Signing is not available, so the webhook is protected by three things:** Basic Auth credentials in the webhook URL, an unguessable per-tenant token in the address (`MailboxHash`), and an optional IP allowlist. Wrong credentials get 403 (which also stops Postmark retrying). A valid login with an unknown token gets 200 and nothing is stored, so the endpoint does not reveal which tokens exist. Brief section 7 asks for signature verification; this is the strongest option Postmark offers.
2. **Large emails will not all reach us on Vercel.** With the 4.5 MB body limit and base64 overhead, an email with more than about 3.3 MB of attachments gets a 413 before our code runs. Typical invoices are well under that, but scans can be larger. Options: accept the limit and rely on the fallback below; use Vercel's large-body beta; or run the handler on a host with a higher limit (the handler is written to be portable for this reason).
3. **Oversized messages must never disappear silently.** Two cases:
   - **Reached the handler but over our own limit** (an attachment over 10 MB, or a file we cannot accept): store an `inbound_messages` row with status `too_large`, write an audit event, show a visible alert to admins and approvers on Home and the review queue until acknowledged (the table and acknowledge policy already exist), and email the sender a plain message asking them to upload the file manually in Clearpost.
   - **Never reached the handler** (rejected by the host): Postmark lists it as an Inbound Error. A scheduled reconciliation job lists failed inbound messages through the Postmark API and raises the same alert (the message still carries its To address, so the tenant is known). The exact list endpoint and filter must be confirmed when the Postmark account exists.
4. **Replying to the sender is outbound email**, which needs a Postmark sender signature or verified domain. To avoid sending mail to forged sender addresses, reply only to messages that arrived with a valid tenant token, once per message, and only when SPF/DKIM results in the message headers pass (confirm the header names from a real payload).

## Portable handler

```
core:      handleInboundEmail(request: Request, deps: InboundDeps): Promise<Response>
adapters:  app/api/intake/postmark/route.ts (Next.js)  and  any Fetch-API host (Cloudflare Workers, Deno, Node)
deps:      authCheck, tenantByToken, storeFile, createInvoiceRecord, enqueueJob, recordMessage, notifySender, clock, limits
```

The core uses only the Web-standard `Request`/`Response`, no Next.js or Vercel imports, and receives everything else as dependencies, so moving hosts is a new adapter and new dependency wiring. It responds quickly: it stores the files and queues the work, and does no AI calls inside the request.

Other rules: intake is idempotent on the Postmark message id; files over 10 MB, or images under 10 KB (signatures and logos), are skipped; the subject line and body are never stored; nothing in the handler logs invoice contents.

## Variables to add later

| Variable | Purpose |
| --- | --- |
| `POSTMARK_INBOUND_USER`, `POSTMARK_INBOUND_PASSWORD` | Basic Auth credentials you choose and put in the Postmark webhook URL |
| `INBOUND_EMAIL_LOCAL`, `INBOUND_EMAIL_DOMAIN` | Build each tenant's forwarding address `local+token@domain` |
| `POSTMARK_SERVER_TOKEN` | Reconciliation job and replying to senders |
| `POSTMARK_FROM_ADDRESS` | The verified sender address for replies |
