# Volume test (stage E)

Run 2026-12-10 12:33 UTC on the local stack, with `npm run test:volume` (tasks/volume.task.ts).

500 synthetic invoices arrive at once in a fresh organisation (the evaluation world's 13 suppliers in turn), and the
real worker processes them: intake, reading in fixture mode (recorded readings: no AI is called) and the checks.

| Measure | Result |
| --- | --- |
| Invoices | 500 |
| Arrival (store the file, create the invoice, queue intake) | 10.9 s |
| Queue drained (intake, reading, checks) | 52.7 s, in 1 worker pass (including any wait for a retry's backoff) |
| Throughput | 569 invoices a minute |
| Jobs (this organisation) | 1500: 0 needed a retry and succeeded on it, **0 stopped** |
| Read exactly once | 500 of 500 |
| Final statuses | ready 424, needs_review 76 |

What this shows: the queue drains a burst of 500 invoices without failures or double processing, and the database
copes with the queries the checks make as the organisation grows (duplicate checks look at all earlier invoices).

What it does not measure: the AI's own time (live reading takes a few seconds per invoice, within the spending caps),
Xero's rate limits on posting, or hosted latency. On the free plan the scheduled worker runs once a day; in
production it runs every ten minutes, and uploads, emails and approvals start it straight away.

(Synthetic PDFs generated in 0.6 s, not counted above.)

## Gate: the signed-in path (module entitlements)

The queries above run with the server key, which skips the database's row rules. These run as a signed-in admin
with two-step verification, so every row rule applies, including the accounts payable module rule (migration
0048). Each is run 20 times after a warm-up. **Pass if every 95th percentile is at most 500 ms.**

| Query (as the signed-in admin) | Rows | 95th percentile |
| --- | --- | --- |
| Review queue: the newest 50 invoices | 50 | 158 ms |
| Count of invoices awaiting review | 500 | 340 ms |
| Every invoice line (counted) | 500 | 301 ms |
| The audit trail: the newest 100 entries | 100 | 450 ms |

**Result: PASS.** The count seen by the admin matches the server's (500), so the
rule hides nothing it should show. Database test 320 checks the plan: the module rule runs once per query.
