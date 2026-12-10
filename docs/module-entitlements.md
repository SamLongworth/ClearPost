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

## Release checklist (staging: clearpost-staging, `zfukmtoppprixqomkshj`)

Follow in order. Stop at any step whose result is not what it says, and tell Claude. SQL steps run in the Supabase
SQL editor of **clearpost-staging**. Terminal steps run in PowerShell. Nothing here touches Xero beyond reading
which organisation is connected (Demo Company only).

`0048` is held in `supabase/held/`, not in `supabase/migrations/`, so no `db:push` before step 12 can apply it.

### A. Make staging's migration history match what is really there

1. **Check that 0042 to 0045 are on staging.** Run this; every column should say `true`:

   ```sql
   select
     to_regprocedure('public.tenant_settings_audit()') is not null           as m0042_settings_audit,
     to_regclass('public.ops_heartbeats') is not null
       and to_regprocedure('public.operator_purge_tenant(uuid, text, text, text, integer)') is not null as m0043_operations,
     to_regclass('public.member_profiles') is not null
       and to_regprocedure('public.tenant_members_admin(uuid)') is not null as m0044_team,
     to_regprocedure('public.rotate_inbound_token(uuid)') is not null        as m0045_new_address;
   ```

   If any column is `false`, stop: that migration is not on staging.

2. **Link the branch's folder to staging** (its link is separate from the main folder's). In
   `C:\Users\Sam\Documents\ClearPost-entitlements`:

   ```powershell
   npx supabase link --project-ref zfukmtoppprixqomkshj
   ```

   Enter the staging database password when asked. Then check the link (expect `zfukmtoppprixqomkshj`):

   ```powershell
   Get-Content supabase\.temp\project-ref
   ```

3. **See staging's recorded history** (same folder):

   ```powershell
   npx supabase migration list --remote
   ```

   If 0042 to 0045 show locally but not remotely, while step 1 said `true` for all four, they were applied without
   being recorded (for example in the SQL editor). Record them, which runs no SQL:

   ```powershell
   npx supabase migration repair --status applied 20261216000042 20261217000043 20261218000044 20261219000045
   ```

   Run `npx supabase migration list --remote` again: 0001 to 0045 must now be in both columns, and 0046 and 0047
   local only. Do not repair 0046, 0047 or 0048.

### B. Before pushing 0046 and 0047

4. **No unexpected module rows.** Expect no rows (0047 refuses to apply otherwise):

   ```sql
   select tenant_id, module_key, status from public.module_entitlements where module_key <> 'ap' or status = 'requested';
   ```

5. **Note the Demo Company organisation.** Expect one row, the organisation connected to the Xero Demo Company:

   ```sql
   select t.slug, t.name, c.external_org_name from public.connections c join public.tenants t on t.id = c.tenant_id where c.provider = 'xero';
   ```

### C. Push 0046 and 0047

6. **Push**, from `C:\Users\Sam\Documents\ClearPost-entitlements`:

   ```powershell
   npm run db:push
   ```

   In the list, 0001 to 0045 must be in both columns. **The dry run must list exactly
   `20261220000046_entitlement_status_ended.sql` and `20261220000047_module_entitlements.sql`**, nothing else.
   Only then type `push`.

7. **Every organisation has accounts payable, and the Demo Company organisation is among them.** Expect **no rows**:

   ```sql
   select t.slug, t.name, e.status, e.starts_on, e.ends_on
   from public.tenants t
   left join public.module_entitlements e on e.tenant_id = t.id and e.module_key = 'ap'
   where e.tenant_id is null
      or e.status <> 'active'
      or (e.starts_on is not null and e.starts_on > (now() at time zone 'Europe/London')::date)
      or (e.ends_on is not null and e.ends_on < (now() at time zone 'Europe/London')::date);
   ```

   And expect one row, with `status` `active`:

   ```sql
   select t.slug, t.name, c.external_org_name, e.status
   from public.connections c
   join public.tenants t on t.id = c.tenant_id
   join public.module_entitlements e on e.tenant_id = t.id and e.module_key = 'ap'
   where c.provider = 'xero';
   ```

### D. Deploy the code

8. **Tell Claude to deploy.** Claude merges `feature/module-entitlements` into `main` and pushes; Vercel deploys
   staging. Claude checks the health check, that `/` takes you straight to `/payables`, and that your pages work.
9. **Sign in as your own admin (Staging Test Ltd).** Everything works as before; the Overview is now at
   `/payables`, and the Activity log shows "Accounts payable switched on by Clearpost" from step 6.

### E. The second organisation

10. **Create the review test organisation** if it does not exist yet (after step 6: it grants accounts payable
    through the new operator function). From `C:\Users\Sam\Documents\ClearPost`, with the staging keys set in the
    terminal as in `docs/runbook.md`, "Review test organisation":

    ```powershell
    npm run staging:review-org
    ```

### F. Push 0048

11. **Run step 7's two checks again.** Same results: no rows, then one `active` row.
12. **Tell Claude to put 0048 back.** Claude moves it from `supabase/held/` to `supabase/migrations/` on `main` and
    commits (nothing is pushed to the database). Then, from `C:\Users\Sam\Documents\ClearPost` (already linked to
    staging), check `Get-Content supabase\.temp\project-ref` says `zfukmtoppprixqomkshj`, and run:

    ```powershell
    npm run db:push
    ```

    **The dry run must list exactly `20261220000048_module_enforcement.sql`.** Only then type `push`.

### G. Test with the second organisation without the module

13. **Your own organisation still works**: sign in as your admin; review queue, an invoice, settings and the
    activity log all load as before.
14. **Suspend the review organisation.** In your own terminal, set `ENTITLEMENT_SUPABASE_URL`,
    `ENTITLEMENT_SUPABASE_SERVICE_ROLE_KEY`, `ENTITLEMENT_CONFIRM_REF=zfukmtoppprixqomkshj`,
    `ENTITLEMENT_SLUG=review-test-org`, `ENTITLEMENT_CONFIRM_SLUG=review-test-org`, `ENTITLEMENT_STATUS=suspended`,
    `ENTITLEMENT_OPERATOR=<your name>` and `ENTITLEMENT_REASON=Staging test`, then `npm run ops:entitlement`. It
    reports the change.
15. **As its admin** (`test-accounts/staging-review.local.json`, in a private browser window): signing in lands on
    "No modules switched on". Typing `/review-queue`, `/payables`, `/suppliers` or `/settings/email-intake` comes
    back to it. Settings shows Team and Organisation settings, with no accounts payable links. The activity log shows
    "Accounts payable suspended by Clearpost" and no invoice entries.
16. **As its budget holder**: the same message.
17. **As your own admin**: nothing from the review organisation appears anywhere.
18. **Reactivate it**: the same command with `ENTITLEMENT_STATUS=active` and a reason. Its admin lands on its
    accounts payable overview again, with its sample invoices as before.
19. **See its history**: the same command with `ENTITLEMENT_STATUS` removed
    (`Remove-Item Env:ENTITLEMENT_STATUS`). It lists accounts payable `active`, last changed by you.

## Rolling back 0048

If something is wrong after step 12. Removes the rules and the function checks and puts the original functions back, in one transaction. 0047 can stay:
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
