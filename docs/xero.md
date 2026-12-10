# Xero integration: operator notes

## Setting up the Xero app

1. At developer.xero.com create an app of type **Web app** (standard authorization code flow, with a client secret).
2. Add the redirect URI exactly as in `XERO_REDIRECT_URI`, for example `http://localhost:3000/api/xero/callback` locally. Xero accepts `http://localhost` but not `http://127.0.0.1`. Production needs the https URL.
3. Generate a client secret. Put `XERO_CLIENT_ID` and `XERO_CLIENT_SECRET` in `.env.local` (locally) or the hosting environment. Never commit them.
4. Develop only against a Xero **demo company**.

## Scopes requested

`offline_access accounting.invoices accounting.attachments accounting.contacts.read accounting.settings.read`

These are Xero's granular scopes (assigned to new apps since March 2026; the broad `accounting.transactions` is deprecated and only kept for older apps until September 2027). `accounting.invoices` and `accounting.attachments` are for Week 3 posting; they are requested now so a client consents once. Check the app's scope settings in the developer portal match.

## PKCE

Xero documents PKCE only for "Auth Code with PKCE" apps, which have no client secret. Whether a Web app also accepts `code_challenge` is not documented. `XERO_USE_PKCE=true` sends it; leave it `false` unless a test against the demo company succeeds with it on. The `state` parameter is always used and verified, bound to the user and tenant in an encrypted, 10-minute cookie.

## Token storage and key rotation

Tokens are encrypted with AES-256-GCM in `connection_secrets.encrypted_tokens`, with the key version in `key_version` and the row identity as additional authenticated data.

- `ENCRYPTION_KEYS="1:<base64>"`, `ENCRYPTION_KEY_CURRENT=1`.
- Generate a key: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
- To rotate: append a new version (`1:<old>,2:<new>`), set `ENCRYPTION_KEY_CURRENT=2`, deploy. Rows are re-sealed with key 2 the next time they are used (every sync refreshes tokens, so within about six hours). Only remove key 1 once `select count(*) from connection_secrets where key_version = 1` returns 0.
- Losing every key means every client must reconnect Xero. Keep keys in the secrets manager, not on a laptop.

## Refresh and re-authorisation

Access tokens last 30 minutes and are refreshed when less than 5 minutes remain. Refresh tokens last 60 days and rotate on every refresh; concurrent refreshes are settled with a version counter. A daily keepalive refreshes any connection whose refresh token is 20 days old. If Xero rejects the refresh token (`invalid_grant`), the connection becomes `needs_reauth`, an audit event is written, and Home and the Xero page show "Needs reconnecting" with a Reconnect button for admins.

## Sync

Every six hours (cron `/api/worker`, every 10 minutes, picks up due work), and on "Sync now" and straight after connecting:

- Accounts and Contacts with `If-Modified-Since` (contacts paged 100 at a time, all contacts kept because a customer can later become a supplier, with a full pass weekly because Xero does not report IsSupplier changes through If-Modified-Since).
- TaxRates and TrackingCategories in full (small, no documented If-Modified-Since); items no longer returned are marked `DELETED`.
- Bank details from Xero contacts are not stored yet. They arrive encrypted with the checks engine in Week 2.

## Rate limits

Per organisation: 60 calls a minute, 5 concurrent, 1,000 a day on the Starter tier (5,000 on paid tiers). The client stops itself when `X-MinLimit-Remaining` drops to 5. On HTTP 429 it reads `Retry-After`, pauses the connection (`rate_limited_until`) and requeues the job for exactly that time without using up an attempt. Other failures back off exponentially from 30 seconds to an hour; after 8 attempts the job is `dead`.

`XERO_MAX_CONNECTIONS` (default 5, the Starter limit) stops new connections when the app is full.

## Posting (Week 3)

Nothing is posted unless `XERO_POSTING_ENABLED=true` on the server; until then posting jobs wait and the invoice says so. Approving with "Approve and post" queues `invoice.post` (database trigger `queue_posting`, key `invoice.post:<invoice id>:<attempt>`). The job (`modules/ap/pipeline/post.ts`) uses `lib/xero/posting.ts`:

1. **Checks before sending:** demo company (`IsDemoCompany`), lock dates (`PeriodLockDate`, `EndOfYearLockDate`), currency enabled (`GET /Currencies`, only if not the base currency), contact exists and is not archived (`GET /Contacts/{id}`), every account code exists and is not archived, every tax type is active. Any failure stops with a plain reason; nothing is created.
2. **Find an existing document, in order:** the Xero id an earlier attempt saved; then `Reference == "Clearpost <invoice id>"` (bills only, and only once `REFERENCE_SEARCH_CONFIRMED` is set after the live demo run); then same type, contact and date, filtered in code to the same number and total, ignoring deleted and voided. Exactly one match that is clearly ours (our Reference or Url) is adopted. One that is not clearly ours, or more than one, stops the posting for a person (`duplicate_ambiguous`). Nothing is ever created when it is ambiguous.
3. **Create** with `PUT /Invoices` or `PUT /CreditNotes` (`unitdp=4`, `Idempotency-Key: clearpost:<invoice id>:<attempt>`). The id is saved the moment it comes back.
4. **Total check:** if Xero's total differs from the invoice, the draft is kept, the posting fails with both totals, and a retry uses the same draft once it has been corrected in Xero.
5. **Attach** the stored document (`PUT .../Attachments/<name>`, which overwrites, so repeating it is safe).

`xero_postings` holds one row per invoice: attempt, state (`queued`, `working`, `created`, `attached`, `done`, `failed`), Xero id, failure code and reason. Xero's own validation text (`xero_message`, at most 300 characters) is readable only through `posting_xero_message()`, by admins and approvers with two-step verification. It is never logged, put in an audit event or sent to error reporting.

Waiting: if Xero is not connected or needs reconnecting, the job waits an hour at a time without using an attempt, and the invoice shows why. A job that runs out of attempts fails the invoice (`retries_exhausted`). Admins see failed postings and stopped jobs at Settings, Errors.

To investigate one invoice: `select attempt, state, xero_document_id, adopted, failure_code, failure_reason from xero_postings where invoice_id = '...';`

## Disconnecting and investigating

- Disconnect (admin, Xero page) revokes the refresh token at Xero, deletes the stored tokens and marks the connection `disconnected`. Synced reference data is kept.
- A tenant can only reconnect the same Xero organisation it used before. Switching organisation is an operator task: clear `external_org_id` (and the reference data) in the database first.
- One Xero organisation can only belong to one tenant at a time (unique index).
- `connections.last_sync_error` and `jobs.last_error` hold our own short messages only. Tokens and response bodies are never logged or stored.
- Failed or stuck work: `select type, status, attempts, last_error, run_after from jobs where tenant_id = '...' order by created_at desc;`

## Environment variables

| Variable | Purpose |
| --- | --- |
| `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET` | Xero Web app credentials |
| `XERO_REDIRECT_URI` | Must match the app's redirect URI exactly |
| `XERO_USE_PKCE` | `false` by default, see above |
| `XERO_MAX_CONNECTIONS` | Connection cap for the Xero app tier |
| `ENCRYPTION_KEYS`, `ENCRYPTION_KEY_CURRENT` | Token encryption keys |
| `CRON_SECRET` | Shared secret Vercel Cron sends to `/api/worker` |
| `XERO_POSTING_ENABLED` | `true` turns posting on. Off by default: posting jobs wait and nothing is sent |
| `APP_BASE_URL` | The link back to Clearpost on each bill (`Url`), invoice id only. Sent only for a public `https` address without a port: Xero refuses ports, so it is left out locally |
| (removed) `XERO_ALLOW_LIVE_POSTING` | Replaced by the per-tenant live posting switch (`tenants.live_posting_enabled`, migration 0034): off by default, changed only by an operator with `npm run operator:live-posting` (service role; audited with operator and reason), read before every post, and honoured on a production server only. Every other tenant stays demo-company only |
