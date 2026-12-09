# Volume test (stage E)

Run 2026-12-09 20:14 UTC on the local stack, with `npm run test:volume` (tasks/volume.task.ts).

500 synthetic invoices arrive at once in a fresh organisation (the evaluation world's 13 suppliers in turn), and the
real worker processes them: intake, reading in fixture mode (recorded readings: no AI is called) and the checks.

| Measure | Result |
| --- | --- |
| Invoices | 500 |
| Arrival (store the file, create the invoice, queue intake) | 11.6 s |
| Queue drained (intake, reading, checks) | 60.8 s, in 2 worker passes (including any wait for a retry's backoff) |
| Throughput | 493.1 invoices a minute |
| Jobs (this organisation) | 1500: 0 needed a retry and succeeded on it, **0 stopped** |
| Read exactly once | 500 of 500 |
| Final statuses | needs_review 76, ready 424 |

What this shows: the queue drains a burst of 500 invoices without failures or double processing, and the database
copes with the queries the checks make as the organisation grows (duplicate checks look at all earlier invoices).

What it does not measure: the AI's own time (live reading takes a few seconds per invoice, within the spending caps),
Xero's rate limits on posting, or hosted latency. On the free plan the scheduled worker runs once a day; in
production it runs every ten minutes, and uploads, emails and approvals start it straight away.

(Synthetic PDFs generated in 0.5 s, not counted above.)

## Observed on an earlier run (9 Dec 2026)

One of 500 file reads from local storage failed under the burst ("could not download"). The job behaved as
designed: it was queued again with a 30-second backoff rather than failing the invoice. That run's harness stopped
waiting before the retry was due, which is why it reported 499 of 500; the harness now waits for retries. On
hosted Supabase storage this should be rarer, and the same retry applies.

