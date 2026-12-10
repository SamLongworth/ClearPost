# Extraction: how a document is read

Operator notes for Week 2, Day 3. The model only transcribes. Everything that decides something is code.

## The pipeline

1. **Intake** (`modules/ap/pipeline/intake.ts`): file checks, hash, duplicate short-circuit. Passing files become `extracting` and queue an `invoice.extract` job.
2. **Extract** (`modules/ap/pipeline/extract.ts`, `lib/ai/*`): reads the document and stores what it says.
3. **Checks** (`modules/ap/pipeline/check.ts`, `lib/checks/*`): supplier matching, coding suggestions and the checks engine set the real status. See [checks.md](checks.md). Requirements carried into Day 4 from the Day 3 review are in [day4-requirements.md](day4-requirements.md).

After extraction an invoice is `needs_review` with no checks. That is an interim, deliberately cautious status: the extraction stage never marks anything ready, flagged or approved, and the model has no field in which it could.

## What is sent to the model

One call per document: the file (PDF or image), a fixed instruction (`lib/ai/prompt.ts`) and a fixed JSON schema (`lib/ai/schema.ts`). No tenant data, no user data, no chart of accounts, no other invoice. Extraction does not need any of them, so one tenant's data cannot reach another's call.

## What the model returns, and what happens to it

A JSON object of transcribed fields: document type, supplier, numbers, dates, currency, totals, bank details as printed, lines, and a 0 to 100 confidence per key field.

- **There is no field for a decision**: no status, check result, nominal code, tax type, "approved" or "verified". The parser (`parseExtraction`) builds a fresh object from the known fields and ignores anything else, so a document that talks the model into adding `"status": "ready"` changes nothing. Unknown keys are counted and reported.
- **The prompt treats the document as untrusted** and tells the model never to follow instructions found inside it.
- Bank details written inside free text (payment terms, address, PO number, line descriptions) are replaced by "[bank details removed]" before anything is stored (`lib/ai/redact.ts`). If such text is found but the bank fields are empty, validation reports `bank_in_text`.
- Text is cleaned of characters the database cannot store (NUL, control characters, broken surrogates), and amounts, quantities and VAT rates outside plausible ranges are stored as empty and reported as `out_of_range`, so a bad reading can never make the job fail for ever.
- Bank details go to `invoice_bank_details` only: AES-256-GCM ciphertext, a keyed HMAC of the normalised details (`BANK_HASH_KEY`), and a masked display string. They are never in the stored extraction JSON, the audit log, or logs.

## Validation, and when the stronger model is used

Code checks the reading for internal consistency (`lib/ai/validate.ts`): required fields present (and net present whenever VAT is), dates real, currency a three-letter code, bank formats plausible and complete (half a UK sort code and account pair is a misreading), credit notes negative and invoices not, net plus VAT equals gross within 1p (VAT missing while net and gross differ is a problem), line amounts add up, the header VAT matches the VAT implied by the line rates, quantity times unit price matches each line, numbers within plausible ranges, and no key field below 60 confidence.

Line amounts may be net or VAT-inclusive: some suppliers print gross line amounts. When the lines add up to the gross total instead of the net, that is a layout, not a misreading: it does **not** trigger the stronger model. The basis is stored in `extraction.meta.line_basis` and VAT-inclusive lines are split into net and VAT when stored, so every stored line is net-based. Any problem, a refusal, a truncated or invalid reply triggers **one** retry on the stronger model. The first pass is Haiku 5.5 at low effort; the retry is Sonnet 5.5 at medium effort (`lib/ai/provider.ts`).

A document whose printed totals are genuinely wrong will therefore cost two calls. That is deliberate (it might be a misreading), and the second reading is kept. The checks engine decides what a wrong total means.

If the retry also fails, its reading is stored with the remaining problems and a plain-English reason, and the invoice stays at needs review. A document the provider declines to read is reported as declined, never as read.

`invoices.currency` is never assumed: if no currency is printed or it cannot be read, it is stored empty, and the checks engine must treat that as needing review.

## Failures, retries and never paying twice

- The Anthropic SDK's own retries are **off** (`maxRetries: 0`) and its logging is off. Every attempt is one call through the spending guard and is recorded; retrying is the job queue's decision.
- Reading is split in two phases. Phase A (paid) records the calls, stores the encrypted bank details and checkpoints the reading in `invoices.extraction` while the invoice is still `extracting`. Phase B (free) writes lines and fields and moves it to `needs_review`. A retry after a failure in phase B repeats only phase B.
- No invoice is ever sent to the model more than 4 times in total (`MAX_PAID_CALLS_PER_INVOICE`); after that it stops at review with a reason.
- A file the provider will not accept (HTTP 400, 413, 415, 422) stops at review at once. A bad key or other rejection kills the job without retries. Missing live configuration waits an hour without using up an attempt.
- Values the database still refuses stop at review with a reason instead of retrying.
- The sweeper (`handleStuckExtractions` in `lib/jobs/queue.ts`) looks at invoices still `extracting` after 30 minutes: if the job died, the invoice goes to review with a reason and is never queued again; if the job vanished, it is queued once more.
- Unexpected errors are logged by type, code and location only, never their message (`describeUnexpected`).

## Cost, per call and per invoice

Every call that is really made is recorded in `ai_calls`: model, tokens, latency, cost in dollars, the exchange rate used and cost in pence (to four decimal places). A call that got no reply (timeout, dropped connection) may still have been billed, so it is recorded with outcome `error` at its worst-case estimated cost and `cost_is_estimate = true`. `invoices.cost_pence` is the total for the invoice. Prices are in `lib/ai/pricing.ts`, with the date they were taken from. **Check them against Anthropic's pricing page before trusting cost figures.** Fixture mode records nothing.

## The spending limit

`AI_SPEND_CAP_USD` is a hard limit. Live AI refuses to run at all without it (and without `ANTHROPIC_API_KEY` and `USD_GBP_RATE`); the error names the missing variable, never its value.

- **Before every call** the guard *reserves* a worst-case estimate of that call (full prompt and document, plus every allowed output token, `MAX_OUTPUT_TOKENS`) and checks that money already spent plus money reserved by calls in flight plus this estimate stays within the limit. If not, the call is never made. After the call the reservation is replaced by the measured cost.
- **Evals**: the limit applies to the run. `--cap-usd` can lower it for one run, never raise it. A run stops at the first interruption and still reports what it spent.
- **The running app** has two limits over the last 24 hours: `AI_SPEND_CAP_USD` across all tenants, and `AI_TENANT_SPEND_CAP_USD` for each tenant (never more than the global one). Both are required for live mode. Reservations are rows in `ai_spend_reservations`, taken by `ai_reserve_spend` under a database lock, so concurrent workers cannot all pass against the same total; `ai_record_calls` records calls and releases their reservations in one transaction. A reservation left by a worker that died expires after 15 minutes. A blocked job goes back in the queue for an hour without using up an attempt, and the invoice stays waiting.
- **Uploads are rate limited** per person and per organisation per hour (`UPLOAD_LIMIT_PER_USER_PER_HOUR`, default 100; `UPLOAD_LIMIT_PER_TENANT_PER_HOUR`, default 300), checked when an upload starts and again when it completes. This bounds how fast anyone can cause spending; the limits above are the hard stop.

## Fixture mode and live mode

`AI_PROVIDER=fixture` (the default) replays recorded results from `evals/fixtures/index.json`, looked up by the file's SHA-256, so uploading one of the generated eval documents gives a perfect reading and any other file gives "could not be read". Nothing is called or spent. Fixture mode is refused when `NODE_ENV=production`. `AI_PROVIDER=live` calls the Anthropic API.

## Running the evals

```powershell
npm run eval:generate            # (re)build the synthetic documents and the fixture index
npm run eval:fixture             # free: replays recorded results; checks the harness and code paths
npm run eval:preflight           # which live settings are present (names only, never values)
npm run eval:live -- --subset smoke    # about 10 awkward cases on a real model
npm run eval:live -- --subset all      # all 84
```

`eval:live` and `eval:preflight` load `.env.local` through Node's `--env-file`; nothing here prints or logs the key. The report covers: fields correct overall and per field, cases fully correct, document-type accuracy, how often Haiku escalated to Sonnet and why, cost split by model (calls, tokens, dollars, pence, mean per call, latency p50 and p95), mean cost per invoice, and pass or fail for each prompt-injection case. A JSON copy is written to `evals/reports/`.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `AI_PROVIDER` | `fixture` (default) or `live` |
| `ANTHROPIC_API_KEY` | Live only |
| `AI_SPEND_CAP_USD` | Hard spending limit (per eval run; across all tenants per 24 hours in the app), required for live |
| `AI_TENANT_SPEND_CAP_USD` | Per-tenant limit per 24 hours, required for live in the app |
| `UPLOAD_LIMIT_PER_USER_PER_HOUR` | Optional, default 100 |
| `UPLOAD_LIMIT_PER_TENANT_PER_HOUR` | Optional, default 300 |
| `USD_GBP_RATE` | Converts dollars to pence, required for live |
| `BANK_HASH_KEY` | Keyed hash for bank details (32 random bytes, base64) |
| `AI_FIXTURE_INDEX` | Optional path to a fixture index (tests) |
