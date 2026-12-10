# Offboarding a client (stage G)

When a client leaves, in three steps, each run by you from your own terminal with that environment's Supabase
URL and secret key set **in the terminal only** (never in a file). Code: `modules/ops/offboard.ts`, run by
`npm run ops:offboard`; the purge itself is the database function `operator_purge_tenant` (migration 0043).

## Before you start

- Agree the end date and the **retention period** after it (how long you keep their data before deleting it).
  This should be in your terms and data processing agreement; a typical choice is 30 days.
- The stop step revokes Clearpost's access in Xero itself: it disconnects at once and queues a job that the
  next worker run carries out (the worker holds the encryption keys; your terminal does not), then deletes the
  keys. The client's activity log records whether Xero confirmed it. If Xero did not, ask the client to remove
  Clearpost under **Settings > Connected apps** in Xero. (Their admin pressing **Disconnect** first does the same.)
- Ask them to turn off the forwarding rule in their mailbox.

Set, once per terminal session:

```powershell
$env:OFFBOARD_SUPABASE_URL = "https://<ref>.supabase.co"
$env:OFFBOARD_SUPABASE_SERVICE_ROLE_KEY = "<that project's secret key>"
$env:OFFBOARD_CONFIRM_REF = "<the same ref again>"
$env:OFFBOARD_SLUG = "<the organisation's slug>"
$env:OFFBOARD_OPERATOR = "<your name>"
```

## 1. Stop (on the leaving date)

```powershell
$env:OFFBOARD_STEP = "stop"; npm run ops:offboard
```

- Email intake stops: their address answers exactly like an unknown one, and nothing is stored.
- Xero: the connection is marked disconnected at once; the next worker run revokes Clearpost's access in Xero and
  deletes the keys.
- Work still queued for them is cancelled.
- The agreed period starts now (`offboarded_at`). Their people can still sign in and read until the purge, so
  they can check the export.

## 2. Export (any time after stopping)

```powershell
$env:OFFBOARD_STEP = "export"; npm run ops:offboard
```

Writes `exports/<slug>-<date>/` (never committed): `invoices.csv`, `audit-trail.csv`, the documents Clearpost
still holds, and a README. Spreadsheet formulas are neutralised; bank details are never included. It holds the
client's data: send it to them securely (for example a password-protected archive, with the password sent
separately), then delete your copy. The export is recorded in their audit trail.

## 3. Purge (after the agreed period)

```powershell
$env:OFFBOARD_STEP = "purge"
$env:OFFBOARD_CONFIRM_SLUG = "<the slug again>"
$env:OFFBOARD_REASON = "Contract ended <date>; <n> days agreed"
$env:OFFBOARD_MIN_DAYS = "<n>"
$env:OFFBOARD_DELETE_USERS = "yes"   # optional: delete people who belonged to no other organisation
npm run ops:offboard
```

Every condition is checked before anything is deleted: the slug typed twice, the stop step done, the agreed
period passed, an operator and a reason. Then their files are deleted from storage, and every row is deleted,
the audit trail included. The audit trail is append-only, so this is the one deliberate exception: only the
service role can run it, and it is recorded in `ops_purge_log` (who, when, why, and how much was deleted),
which outlives the organisation.

## Copies that remain elsewhere

| Where | How long |
| --- | --- |
| Supabase backups | Up to 7 days after the purge (rolling daily backups, production plan) |
| Postmark | Its message retention for emails received or sent for them |
| Anthropic | Its API retention for documents read (see the Data protection overview) |
| Sentry | Error reports (no client content) expire under Sentry's retention |
| Xero | Their own data, in their own Xero organisation: untouched |
| The export you sent | Deleted by you after sending |
