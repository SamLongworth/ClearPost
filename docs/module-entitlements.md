# Module entitlements

Each client organisation has a set of modules (accounts payable now, others later). An organisation without a
module cannot see or change that module's data, in any role: the database refuses it (row rules and function
checks, migration 0048), and the app's pages, actions and API routes refuse it too. Roles still decide what each
person can do inside a module. Two-step verification, segregation of duties and every other rule are unchanged.

Only the platform operator grants, changes or removes a module, with the server key: `npm run ops:entitlement`, or
`operator_set_entitlement` in the Supabase SQL editor. Nobody signed in can, and nobody can read another
organisation's modules. Every change goes into the organisation's audit trail, with who, when, why, and the status
and dates before and after. A change made by hand in the SQL editor is still recorded, as "unknown (direct database
change)". Entitlements are never deleted; a module is removed by setting it to `ended`.

| Status | Meaning |
| --- | --- |
| `active` | The module works, from `starts_on` (if set) to `ends_on` (if set), UK calendar days. |
| `suspended` | Temporarily off (for example an unpaid invoice). Data hidden, not deleted. Can be reactivated. |
| `ended` | Off for good. Data hidden, not deleted; it is removed by offboarding at the end of the agreed retention period. |

An active entitlement whose end date passes becomes `ended` on the next worker run (audited as "Clearpost (end date
reached)").

## What happens when accounts payable stops (suspended, ended, or the end date passes)

- **Approved invoices not yet sent to Xero** lose their approval and go back to review, with a note and an audit
  line. Someone must review and approve them again after the module comes back: bank details, the supplier or the
  accounting period may have changed in the meantime. Their queued postings are cancelled.
- **A posting already under way with Xero** (a draft already created, or its attachment pending) is left as it is.
  Its job is held and finishes when the module comes back, so Xero never gets a duplicate bill.
- **Everything else is held, not cancelled**: reading, checks, Xero syncs. These resume as they were on
  reactivation; they only prepare invoices for review.
- **Queued emails** about accounts payable (notifications, department approval requests) are dropped as out of date.
- **Email intake** answers like an unknown address: emails are accepted by the webhook and nothing is stored.
- **File retention keeps running**: invoice documents are still deleted on schedule after posting or rejection, as
  the organisation's retention setting promises.
- **Nothing is deleted** by suspending or ending. Data is deleted only by offboarding (`docs/offboarding.md`).

### For the customer contract and privacy policy

Not legal advice: have these checked before they go into a contract. Points to cover:

- **Suspension and ending**: you may suspend a module (for example for non-payment) or end it at the end of the term.
  While suspended or ended, nobody in the client's organisation can use the module or see its data, and Clearpost
  stops processing for it: no emails are read, nothing is posted to Xero.
- **Approvals on suspension**: invoices approved but not yet posted lose their approval and must be approved again
  after reactivation. Say this plainly, so a client is not surprised that an approval "disappeared".
- **Retention after ending**: data is kept, unreadable by anyone at the client, for the agreed period after the end
  date (state the number of days), so it can be exported on request or the module reactivated; then it is deleted
  as described in the offboarding process. Backups expire on the hosting provider's own schedule after that (state
  it; see `docs/offboarding.md`).
- **Invoice documents** are deleted a set number of days after posting or rejection (the organisation's setting)
  whatever the module's status, so an export after ending may not include documents already deleted.
- **Export**: the client can ask for an export of its data during the retention period.
- **The audit trail** records module changes with the reason given. Reasons are visible to the client's admins.

The privacy policy should say the same in short: what happens to data when a service is suspended or ends, how long
it is kept and why, and when it is deleted (including backups).

## Before pushing 0047

0047 refuses to apply if `module_entitlements` holds a module key other than `ap` or a status of `requested`. Check
first in the SQL editor (expect no rows):

```sql
select tenant_id, module_key, status from public.module_entitlements where module_key <> 'ap' or status = 'requested';
```

0047 changes no access. It gives every existing organisation accounts payable (`active`, one audit line each) and
refuses to apply if any organisation would be left without it.

## Release order

1. Push **0046** (`20261220000046_entitlement_status_ended.sql`) and **0047** (`20261220000047_module_entitlements.sql`).
2. Deploy the code. It works with or without 0048: it reads entitlements, and 0047 gave everyone accounts payable.
3. Run the check below, then push **0048** (`20261220000048_module_enforcement.sql`). This is where access changes.

## Before pushing 0048

Every organisation that should keep accounts payable must have it live today. In the SQL editor, expect **no rows**:

```sql
select t.slug, t.name, e.status, e.starts_on, e.ends_on
from public.tenants t
left join public.module_entitlements e on e.tenant_id = t.id and e.module_key = 'ap'
where e.tenant_id is null
   or e.status <> 'active'
   or (e.starts_on is not null and e.starts_on > (now() at time zone 'Europe/London')::date)
   or (e.ends_on is not null and e.ends_on < (now() at time zone 'Europe/London')::date);
```

And confirm the organisation connected to the Xero Demo Company keeps accounts payable (expect one row, `active`):

```sql
select t.slug, t.name, c.external_org_name, e.status
from public.connections c
join public.tenants t on t.id = c.tenant_id
join public.module_entitlements e on e.tenant_id = t.id and e.module_key = 'ap'
where c.provider = 'xero';
```

## Manual test on staging (after 0048)

Uses the review test organisation (`npm run staging:review-org`; its four accounts are in
`test-accounts/staging-review.local.json`) as the second organisation. Demo Company only for Xero; nothing here
touches Xero.

1. **Suspend it**, in your own terminal (keys set as for the other operator tasks):
   `ENTITLEMENT_SLUG=review-test-org`, `ENTITLEMENT_CONFIRM_SLUG=review-test-org`, `ENTITLEMENT_STATUS=suspended`,
   `ENTITLEMENT_OPERATOR=<your name>`, `ENTITLEMENT_REASON=Staging test`, then `npm run ops:entitlement`.
2. **As its admin**: signing in lands on "No modules switched on". Typing `/review-queue`, `/payables`,
   `/suppliers` or `/settings/email-intake` comes back to that message. Settings shows Team and Organisation but no
   accounts payable links. The activity log shows the "Accounts payable suspended by Clearpost" entry and no invoice
   entries.
3. **As its budget holder**: the portal shows the same message.
4. **As your own admin (Staging Test Ltd)**: everything works as before, and nothing from the review organisation
   appears anywhere.
5. **Email intake**: send an invoice to the review organisation's address. Nothing appears for it (check Recent
   emails after step 6: there is no record of the email).
6. **Reactivate it** (`ENTITLEMENT_STATUS=active`, a reason). Its admin lands on its accounts payable overview again,
   with its data as before. Any invoice that was approved and not yet posted is back in review with the note.
7. Run `npm run ops:entitlement` with no status to see its history line.

## Rolling back 0048

Removes the rules and the function checks and puts the original functions back, in one transaction. 0047 can stay:
on its own it changes no access. Run in the SQL editor, then deploy the previous code if needed:

```sql
begin;
do $$
declare r record;
begin
  -- 1. The row rules.
  for r in select tablename, policyname from pg_policies
           where schemaname = 'public' and (policyname like '%\_requires\_ap\_module' escape '\' or policyname = 'invoice_events_invoice_entries_require_ap_module')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
  -- 2. The function checks: drop each wrapper and give the original its name back, as callable as before.
  for r in select p.proname, pg_get_function_identity_arguments(p.oid) as args from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like '%\_\_ap' escape '\'
  loop
    execute format('drop function public.%I(%s)', left(r.proname, -4), r.args);
    execute format('alter function public.%I(%s) rename to %I', r.proname, r.args, left(r.proname, -4));
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', left(r.proname, -4), r.args);
  end loop;
  drop function public.require_module_for(text, uuid);
end;
$$;
delete from supabase_migrations.schema_migrations where version = '20261220000048';
commit;
```

(The last statement tells the CLI 0048 is no longer applied, so it can be pushed again later.)

## Granting a module to a new organisation

See `docs/runbook.md`, "Onboarding a client". There is no automatic default: an organisation with no entitlement
has no module.

## The contact address on the "No modules" screen

Set `NEXT_PUBLIC_CONTACT_EMAIL` (for example in Vercel) to the address clients should write to. Without it, the
screen says to contact their Clearpost account manager.
