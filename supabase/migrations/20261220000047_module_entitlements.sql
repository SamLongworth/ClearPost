-- Module entitlements, part 1 of 2 (plan approved 2026-12-10). Data model, helpers, the audit trail, the operator
-- functions, holding background jobs, and the backfill. This migration changes NO access on its own: the rules that
-- enforce entitlements are in 0048, pushed after the code that reads entitlements is deployed.
--
-- Entitlements are per organisation. Roles still decide what a person can do inside a module. Only the platform
-- operator (the server key: operator_set_entitlement, never a signed-in user) grants or removes a module. Every
-- change is written to the append-only trail (invoice_events, organisation-level). Entitlements are never deleted:
-- a module is removed by setting it to 'ended'. Ending or suspending hides the module's data; it deletes nothing.

-- ------------------------------------------------------------------ the catalogue

create table public.modules (
  key  text primary key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (length(btrim(name)) between 1 and 60)
);
insert into public.modules (key, name) values ('ap', 'Accounts payable');
alter table public.modules enable row level security;
create policy modules_select on public.modules for select to authenticated using (true);
grant select on public.modules to authenticated;

-- Refuse clearly (instead of failing on a constraint) if staging or production holds a key or status this
-- migration does not know. See docs/module-entitlements.md, "Release checklist", step 4.
do $$
declare v_bad text;
begin
  select string_agg(distinct module_key, ', ') into v_bad from public.module_entitlements where module_key <> 'ap';
  if v_bad is not null then
    raise exception 'module_entitlements holds module keys that are not in the catalogue: %. Remove or rename them first.', v_bad;
  end if;
  if exists (select 1 from public.module_entitlements where status = 'requested') then
    raise exception 'module_entitlements holds rows with status ''requested''. Set them to active, suspended or ended first.';
  end if;
end;
$$;

-- ------------------------------------------------------------------ the entitlement row

alter table public.module_entitlements
  add column starts_on  date,
  add column ends_on    date,
  add column reason     text check (reason is null or length(reason) <= 500),
  add column changed_by text check (changed_by is null or length(changed_by) <= 120),
  add constraint module_entitlements_module_fk foreign key (module_key) references public.modules (key),
  add constraint module_entitlements_status_check check (status in ('active', 'suspended', 'ended')),
  add constraint module_entitlements_dates_check check (starts_on is null or ends_on is null or ends_on >= starts_on);

-- Members keep reading their own organisation's rows (policy module_entitlements_select, migration 0003); nobody
-- signed in can write them (nothing was ever granted; made explicit here).
revoke insert, update, delete, truncate on public.module_entitlements from anon, authenticated;

-- ------------------------------------------------------------------ helpers

-- Today in the UK: an entitlement starts and ends on UK calendar days.
create function public.entitlement_live(p_status public.entitlement_status, p_starts date, p_ends date)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_status = 'active'
     and (p_starts is null or p_starts <= (now() at time zone 'Europe/London')::date)
     and (p_ends is null or p_ends >= (now() at time zone 'Europe/London')::date);
$$;

-- Has the signed-in person's organisation got this module, live today? False for any organisation the caller does
-- not belong to, so it never reveals another organisation's modules. There is deliberately no "or the server"
-- branch: server code uses tenant_has_module, which no signed-in user may execute.
create function public.has_module(p_tenant uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.module_entitlements e
    join public.memberships m on m.tenant_id = e.tenant_id and m.user_id = (select auth.uid())
    where e.tenant_id = p_tenant and e.module_key = p_module
      and public.entitlement_live(e.status, e.starts_on, e.ends_on)
  );
$$;

-- The organisations of the signed-in person that have this module, live today. The row rules in 0048 use it as
-- "tenant_id in (select public.module_tenants('ap'))": an uncorrelated subquery, so it runs once per query, not
-- once per row.
create function public.module_tenants(p_module text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.tenant_id
  from public.module_entitlements e
  join public.memberships m on m.tenant_id = e.tenant_id and m.user_id = (select auth.uid())
  where e.module_key = p_module
    and public.entitlement_live(e.status, e.starts_on, e.ends_on);
$$;

-- For the database's own functions (0048): refuse unless the signed-in person's organisation has the module.
create function public.require_module(p_tenant uuid, p_module text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_module(p_tenant, p_module) then
    raise exception '% is not switched on for this organisation.',
      coalesce((select m.name from public.modules m where m.key = p_module), 'This module')
      using errcode = '42501', hint = 'module_not_active';
  end if;
end;
$$;

-- For server code only (service role): does this organisation have the module, live today?
create function public.tenant_has_module(p_tenant uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.module_entitlements e
    where e.tenant_id = p_tenant and e.module_key = p_module
      and public.entitlement_live(e.status, e.starts_on, e.ends_on)
  );
$$;

-- Which module a background job belongs to (null: organisation-level work that always runs, such as email
-- delivery for team invitations and file retention).
create function public.job_module(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_type in ('invoice.intake', 'invoice.extract', 'invoice.check', 'invoice.post', 'invoice.bank_verify',
                              'supplier.bank_recheck', 'notify.send', 'email.send', 'xero.sync', 'xero.keepalive')
              then 'ap' end;
$$;

-- ------------------------------------------------------------------ the audit trail

-- Who made the change: the operator name operator_set_entitlement sets for this transaction, or, for a change made
-- by hand in the SQL editor, "unknown (direct database change)". Stored on the row and in the trail.
create function public.module_entitlements_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.changed_by := coalesce(nullif(btrim(current_setting('clearpost.operator', true)), ''), 'unknown (direct database change)');
  return new;
end;
$$;
create trigger module_entitlements_stamp before insert or update on public.module_entitlements
  for each row execute function public.module_entitlements_stamp();

create function public.module_entitlements_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := coalesce((select m.name from public.modules m where m.key = new.module_key), new.module_key);
  v_word text := case new.status when 'active' then 'switched on' when 'suspended' then 'suspended' else 'ended' end;
begin
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  values (new.tenant_id, null, 'system', null, 'module.entitlement_changed',
          jsonb_build_object(
            'summary', v_name || ' ' || v_word || ' by Clearpost'
                       || case when new.ends_on is not null then ' (until ' || to_char(new.ends_on, 'FMDD Mon YYYY') || ')' else '' end || '.',
            'module', new.module_key,
            'from', case when tg_op = 'UPDATE' then old.status::text end,
            'to', new.status::text,
            'starts_on', new.starts_on, 'ends_on', new.ends_on,
            'from_starts_on', case when tg_op = 'UPDATE' then old.starts_on end,
            'from_ends_on', case when tg_op = 'UPDATE' then old.ends_on end,
            'reason', new.reason,
            'operator', new.changed_by));
  return null;
end;
$$;
create trigger module_entitlements_audit after insert or update on public.module_entitlements
  for each row execute function public.module_entitlements_audit();

-- Never deleted: a module is removed by setting it to 'ended'. The one exception is a whole organisation being
-- purged (the delete then cascades from tenants, inside another trigger: pg_trigger_depth() > 1).
create function public.module_entitlements_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1 then return old; end if;
  raise exception 'Module entitlements are never deleted. Set the status to ended instead.' using errcode = '42501';
end;
$$;
create trigger module_entitlements_no_delete before delete on public.module_entitlements
  for each row execute function public.module_entitlements_no_delete();

-- ------------------------------------------------------------------ stopping a module

-- What happens when a module stops (suspended, ended, or its end date passes). Accounts payable:
--   * Invoices approved but not yet sent to Xero lose their approval and go back to review (status needs_review),
--     with a note and an audit line. Someone must review and approve them again after the module comes back:
--     bank details, the supplier or the period may have changed in the meantime.
--   * Their queued posting jobs are cancelled, and queued AP emails (notifications, department requests) are
--     dropped as out of date.
--   * A posting already under way with Xero (state working, created or attached) is left as it is: its job is held
--     and finishes when the module comes back, so Xero never gets a duplicate bill.
--   * Every other AP job (reading, checks, Xero sync) is held, not cancelled, and resumes as it was.
-- Nothing is deleted.
create function public.apply_module_stop(p_tenant uuid, p_module text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cleared uuid[];
  v_jobs integer := 0;
  v_note text := 'Approval cleared: accounts payable was suspended or ended before this invoice was sent to Xero. Review it and approve it again.';
begin
  if p_module <> 'ap' then return '{}'::jsonb; end if;

  select coalesce(array_agg(i.id), '{}') into v_cleared
  from public.invoices i
  left join public.xero_postings x on x.invoice_id = i.id
  where i.tenant_id = p_tenant and i.status = 'approved'
    and (x.invoice_id is null or x.state in ('queued', 'failed'));

  update public.invoices
     set status = 'needs_review', error = v_note,
         approver_id = null, approved_at = null, post_requested_at = null,
         second_approver_id = null, second_approved_at = null
   where id = any (v_cleared);
  update public.xero_postings
     set state = 'failed', failure_code = 'module_stopped', failure_reason = 'Not sent: accounts payable was suspended or ended.'
   where invoice_id = any (v_cleared) and state = 'queued';
  insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
  select p_tenant, id, 'system', null, 'invoice.approval_cleared',
         jsonb_build_object('summary', 'Approval cleared: accounts payable was suspended or ended before posting. Approve again after review.')
  from unnest(v_cleared) as id;

  update public.jobs
     set status = 'dead', last_error = 'Cancelled: accounts payable was suspended or ended.', finished_at = now(), locked_at = null, locked_by = null
   where tenant_id = p_tenant and status = 'queued'
     and (type in ('notify.send', 'email.send')
          or (type = 'invoice.post' and (payload ->> 'invoiceId')::uuid = any (v_cleared)));
  get diagnostics v_jobs = row_count;

  return jsonb_build_object('approvals_cleared', coalesce(array_length(v_cleared, 1), 0), 'jobs_cancelled', v_jobs);
end;
$$;

-- ------------------------------------------------------------------ the operator's functions

-- The only supported way to grant, change or remove a module: npm run ops:entitlement, or from the Supabase SQL
-- editor. Server key only. Returns what changed.
create function public.operator_set_entitlement(
  p_tenant_slug text, p_module text, p_status public.entitlement_status,
  p_starts_on date, p_ends_on date, p_operator text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_old public.module_entitlements;
  v_new public.module_entitlements;
  v_stop jsonb := '{}'::jsonb;
begin
  if nullif(btrim(coalesce(p_operator, '')), '') is null or length(btrim(p_operator)) > 120 then
    raise exception 'Give your name as the operator (up to 120 characters).' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null or length(btrim(p_reason)) > 500 then
    raise exception 'Give a reason (up to 500 characters). The organisation''s admins can see it in their activity log.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('active', 'suspended', 'ended') then
    raise exception 'The status must be active, suspended or ended.' using errcode = '22023';
  end if;
  if p_starts_on is not null and p_ends_on is not null and p_ends_on < p_starts_on then
    raise exception 'The end date is before the start date.' using errcode = '22023';
  end if;
  select t.id into v_tenant from public.tenants t where t.slug = p_tenant_slug;
  if v_tenant is null then raise exception 'No organisation has the slug "%".', p_tenant_slug using errcode = 'P0002'; end if;
  if not exists (select 1 from public.modules m where m.key = p_module) then
    raise exception 'No module has the key "%".', p_module using errcode = 'P0002';
  end if;

  select * into v_old from public.module_entitlements e where e.tenant_id = v_tenant and e.module_key = p_module for update;
  perform set_config('clearpost.operator', btrim(p_operator), true);
  insert into public.module_entitlements (tenant_id, module_key, status, starts_on, ends_on, reason)
  values (v_tenant, p_module, p_status, p_starts_on, p_ends_on, btrim(p_reason))
  on conflict (tenant_id, module_key) do update
    set status = excluded.status, starts_on = excluded.starts_on, ends_on = excluded.ends_on, reason = excluded.reason
  returning * into v_new;
  perform set_config('clearpost.operator', '', true);

  if not public.entitlement_live(v_new.status, v_new.starts_on, v_new.ends_on) then
    v_stop := public.apply_module_stop(v_tenant, p_module);
  end if;

  return jsonb_build_object('organisation', p_tenant_slug, 'module', p_module,
                            'from', v_old.status::text, 'to', v_new.status::text,
                            'live_today', public.entitlement_live(v_new.status, v_new.starts_on, v_new.ends_on)) || v_stop;
end;
$$;

-- Called by the worker each run: an active entitlement whose end date has passed becomes 'ended' (audited, and the
-- module stops as above). Returns how many ended.
create function public.end_expired_entitlements()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare r record; n integer := 0;
begin
  for r in
    select e.tenant_id, e.module_key, e.ends_on from public.module_entitlements e
    where e.status = 'active' and e.ends_on is not null and e.ends_on < (now() at time zone 'Europe/London')::date
    for update
  loop
    perform set_config('clearpost.operator', 'Clearpost (end date reached)', true);
    update public.module_entitlements
       set status = 'ended', reason = 'The agreed end date (' || to_char(r.ends_on, 'FMDD Mon YYYY') || ') passed.'
     where tenant_id = r.tenant_id and module_key = r.module_key;
    perform set_config('clearpost.operator', '', true);
    perform public.apply_module_stop(r.tenant_id, r.module_key);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ------------------------------------------------------------------ holding background jobs

-- The worker claims a job only if its organisation has the job's module (or the job is organisation-level). A held
-- job stays queued and runs when the module comes back.
create or replace function public.claim_jobs(p_worker text, p_limit integer, p_stale_after interval default interval '10 minutes')
returns setof public.jobs
language sql
set search_path = ''
as $$
  with due as (
    select j.id
    from public.jobs j
    where ((j.status = 'queued' and j.run_after <= now())
           or (j.status = 'running' and j.locked_at < now() - p_stale_after))
      and (public.job_module(j.type) is null or public.tenant_has_module(j.tenant_id, public.job_module(j.type)))
    order by j.run_after
    limit p_limit
    for update skip locked
  )
  update public.jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1
    from due
   where j.id = due.id
  returning j.*;
$$;

-- ------------------------------------------------------------------ who may execute what

-- Signed-in people: has_module and module_tenants only (the row rules and the app need them; both answer only for
-- the caller's own organisations).
revoke execute on function public.has_module(uuid, text) from public, anon;
grant execute on function public.has_module(uuid, text) to authenticated, service_role;
revoke execute on function public.module_tenants(text) from public, anon;
grant execute on function public.module_tenants(text) to authenticated, service_role;

-- Server and internal only. require_module runs inside the database's own functions (as their owner), never called
-- directly by a signed-in person.
do $$
declare f text;
begin
  foreach f in array array[
    'public.require_module(uuid, text)', 'public.tenant_has_module(uuid, text)', 'public.entitlement_live(public.entitlement_status, date, date)',
    'public.job_module(text)', 'public.apply_module_stop(uuid, text)',
    'public.operator_set_entitlement(text, text, public.entitlement_status, date, date, text, text)',
    'public.end_expired_entitlements()', 'public.claim_jobs(text, integer, interval)',
    'public.module_entitlements_stamp()', 'public.module_entitlements_audit()', 'public.module_entitlements_no_delete()']
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ------------------------------------------------------------------ every existing organisation keeps AP

select set_config('clearpost.operator', 'migration 0047', true);
insert into public.module_entitlements (tenant_id, module_key, status, reason)
select t.id, 'ap', 'active', 'Every organisation that existed before module entitlements keeps accounts payable (migration 0047).'
from public.tenants t
on conflict (tenant_id, module_key) do update
  set status = 'active', starts_on = null, ends_on = null, reason = excluded.reason;
select set_config('clearpost.operator', '', true);

do $$
declare v_missing integer;
begin
  select count(*) into v_missing from public.tenants t
  where not exists (select 1 from public.module_entitlements e
                    where e.tenant_id = t.id and e.module_key = 'ap'
                      and public.entitlement_live(e.status, e.starts_on, e.ends_on));
  if v_missing > 0 then
    raise exception '% organisation(s) would be left without accounts payable. Nothing was changed.', v_missing;
  end if;
end;
$$;
