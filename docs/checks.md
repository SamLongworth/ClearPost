# Checks: supplier matching, coding and status

Operator notes for Week 2, Day 4. Every decision here is made by code. The only model involvement is an
optional AI coding suggestion, which is constrained, capped and always reviewed by a person.

## Where it runs

After extraction stores a reading (`invoice.extract`), it queues `invoice.check`
(`modules/ap/pipeline/check.ts`). That job loads one tenant's facts, runs `assessInvoice`
(`lib/checks/assess.ts`), and writes the result: supplier, coding, the five checks, the status and an
`invoice.checked` audit event. The eval runner calls the same `assessInvoice`, so the eval scores exactly the
code the app runs.

The job only acts on an invoice that extraction left at `needs_review` and that has not been checked
(`checked_at` is empty). It never overwrites a person's decision, and running it twice changes nothing.

## Supplier matching (`lib/checks/supplierMatch.ts`)

In order: exact name; normalised name (case, punctuation, `&`/`and`, Ltd, Limited, LLP, PLC ignored); VAT
number. Those three count as a match. Then an archived contact matched the same ways, and finally a close
but different name (similarity of at least 0.85, with a clear best candidate). Both of those are warnings,
never matches. If two contacts match equally, nothing is chosen.

## Coding (`lib/checks/coding.ts`, `lib/ai/coding.ts`)

1. **Supplier history.** The supplier's most-used code. Confidence 95 when it was used at least 3 times and
   on at least 80% of that supplier's bills; otherwise 75.
2. **Coding rule.** A rule for the supplier (90), or a rule whose text appears in a line description (85).
3. **AI.** Used only when there is no history or rule, and never for a likely duplicate. Its confidence is
   capped at 60, so an AI suggestion is always reviewed.

Only active accounts in the EXPENSE class can ever be suggested, from any source. Tax types are chosen by
code from each line's printed VAT rate and the tenant's tax rates, preferring the supplier's usual type. The
model never sets one.

**Untrusted text in the coding prompt (requirement M4).**
- The instructions are fixed and contain no tenant or document data.
- Document text (supplier name, line descriptions) has bank details removed, is cleaned and length-limited,
  and is sent only as delimited JSON data marked untrusted.
- The reply schema is an enum of the tenant's own allowed codes plus `NONE`, and code checks the reply
  against that list again.
- The call goes through the spending guard and is recorded in `ai_calls` with purpose `coding`.
- It is checkpointed on the invoice, so a retry never pays for it twice.

## The five checks (`lib/checks/engine.ts`)

Each check returns pass, warn, fail or **not applicable** (`na`), with a short label for the queue and a plain-English reason. A not-applicable check is neither a pass nor a problem: it does not block ready, is left out of the "4 of 4 passed" count, and is not shown as a square in the queue.

| Check | Pass | Warn | Fail |
| --- | --- | --- | --- |
| Duplicate | No match | | Same supplier and invoice number, or same supplier, total and a date within 3 days, as an earlier invoice |
| Supplier | Exact, normalised or VAT-number match | Fuzzy match, archived contact, or new supplier | |
| Totals | Net + VAT = gross within 1p, and the lines match | Some line amounts unreadable | Totals or line totals differ (line VAT allows half a penny per line for rounding), or net or total missing |
| Bank | Details match an account on file | No bank details printed, but this supplier printed them on an earlier invoice (or has an account on file taken from an invoice); printed but not read or stored reliably; new supplier; nothing on file | Supplier has accounts on file and none matches |

Bank, not applicable: no bank details are printed and the supplier has never printed any (for example a direct-debit supplier). Absence is never a pass.
| Sanity | Date, rates and currency plausible | Dated up to 31 days ahead, older than 12 months, a VAT rate other than 0, 5 or 20%, not GBP or no currency, a credit note, no VAT from a VAT-able supplier, or problems left in the reading (including low confidence) | Dated more than 31 days ahead, or amounts with the wrong sign |

## Status

| Status | When |
| --- | --- |
| `flagged` | Any check fails |
| `needs_review` | A statement or other document; any warning; coding missing, from the AI, or below the tenant's `auto_ready_confidence` (default 90) |
| `ready` | Everything else |

Every invoice, ready or not, still needs a person to approve it. The model's own confidence and document
type never make an invoice more likely to be ready (requirement M3): low confidence only adds a warning,
and a document read as a statement still has its duplicate, supplier and bank checks run.

## Protection in the database (migration 0023)

The trigger `invoices_protect_decided` stops signed-in users writing what the system decides:
- checks, the reading, the supplier match, the coding source, confidence and reason, the checked time,
  cost and model;
- a system status (`ready`, `flagged`, `extracting`, `posted` and so on).

Users can still change the nominal code and make the human decisions: needs review, approve (only from
ready or needs review, never from flagged) and reject. The server (service role) is not affected.

## Evals

`npm run eval:fixture` reports route, status, each check, nominal code, coding source and supplier-match
accuracy, and the count of **wrongly ready** invoices. Any wrongly-ready invoice makes the run exit with
code 3. Coding is replayed from the fixture index, unless `--live --live-coding` is given (a separate paid
call per AI-coded case).
