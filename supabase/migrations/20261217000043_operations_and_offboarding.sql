-- Stages F and G: operations (heartbeat, operator alerts) and client offboarding (docs/monitoring.md,
-- docs/offboarding.md). Everything here is server-only: no grants to anon or authenticated.
--
--  1. ops_heartbeats: when the scheduled worker last ran, so /api/health can say when it has stopped.
--  2. ops_alerts: one row per operator alert or daily summary, so each is sent once (the key is unique).
--  3. tenants.intake_enabled and offboarded_at: stopping a client's email intake, and when offboarding began.
--  4. ops_purge_log and operator_purge_tenant(): deleting a client's data after the agreed period. The audit
--     trail and the other append-only tables refuse deletes, by design, so the purge is the one deliberate,
--     logged exception: only the service role can call it, only for an organisation that was offboarded at least
--     the given number of days ago, only with its slug typed again, and the log row outlives the organisation.

-- ---------------------------------------------------------------- 1. heartbeat
create table public.ops_heartbeats (
  name text primary key check (name in ('worker')),
  at   timestamptz not null
);
insert into public.ops_heartbeats (name, at) values ('worker', now());
alter table public.ops_heartbeats enable row level security;
revoke all on public.ops_heartbeats from anon, authenticated;

-- ---------------------------------------------------------------- 2. operator alerts
create table public.ops_alerts (
  id         uuid primary key default gen_random_uuid(),
  key        text not null unique check (length(key) <= 200),
  kind       text not null check (kind in ('dead_jobs', 'xero_reauth', 'ai_spend', 'emails_failed', 'queue_stuck', 'daily_summary')),
  state      text not null check (state in ('sent', 'logged', 'failed')),
  error      text check (error is null or length(error) <= 300),
  created_at timestamptz not null default now()
);
alter table public.ops_alerts enable row level security;
revoke all on public.ops_alerts from anon, authenticated;

-- ---------------------------------------------------------------- 3. offboarding state
alter table public.tenants
  add column intake_enabled boolean not null default true,
  add column offboarded_at  timestamptz;
-- Signed-in users keep reading only the columns granted in 0039; these two are server-only.

-- ---------------------------------------------------------------- 4. purge
create table public.ops_purge_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,      -- no foreign key: this row outlives the organisation
  tenant_slug    text not null,
  tenant_name    text not null,
  offboarded_at  timestamptz not null,
  operator       text not null check (length(btrim(operator)) > 0 and length(operator) <= 100),
  reason         text not null check (length(btrim(reason)) > 0 and length(reason) <= 500),
  counts         jsonb not null,
  purged_at      timestamptz not null default now()
);
alter table public.ops_purge_log enable row level security;
revoke all on public.ops_purge_log from anon, authenticated;
revoke update, delete, truncate on public.ops_purge_log from service_role;

create function public.operator_purge_tenant(p_tenant uuid, p_confirm_slug text, p_operator text, p_reason text, p_min_days integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t      public.tenants;
  v_counts jsonb;
begin
  select * into v_t from public.tenants where id = p_tenant for update;
  if not found then raise exception 'no such organisation' using errcode = '22023'; end if;
  if p_confirm_slug is distinct from v_t.slug then raise exception 'the slug does not match this organisation' using errcode = '22023'; end if;
  if v_t.offboarded_at is null then raise exception 'this organisation has not been offboarded (run the stop step first)' using errcode = '22023'; end if;
  if p_min_days is null or p_min_days < 0 then raise exception 'say how many days must have passed since offboarding' using errcode = '22023'; end if;
  if v_t.offboarded_at > now() - make_interval(days => p_min_days) then
    raise exception 'the agreed period has not passed: offboarded on %, % days required', v_t.offboarded_at::date, p_min_days using errcode = '22023';
  end if;
  if coalesce(btrim(p_operator), '') = '' or coalesce(btrim(p_reason), '') = '' then
    raise exception 'say who is purging and why' using errcode = '22023';
  end if;

  v_counts := jsonb_build_object(
    'invoices',       (select count(*) from public.invoices where tenant_id = p_tenant),
    'audit_events',   (select count(*) from public.invoice_events where tenant_id = p_tenant),
    'ai_calls',       (select count(*) from public.ai_calls where tenant_id = p_tenant),
    'suppliers',      (select count(*) from public.suppliers where tenant_id = p_tenant),
    'inbound_emails', (select count(*) from public.inbound_messages where tenant_id = p_tenant),
    'memberships',    (select count(*) from public.memberships where tenant_id = p_tenant));
  insert into public.ops_purge_log (tenant_id, tenant_slug, tenant_name, offboarded_at, operator, reason, counts)
    values (v_t.id, v_t.slug, v_t.name, v_t.offboarded_at, btrim(p_operator), btrim(p_reason), v_counts);

  -- The append-only guards are switched off for this transaction only. ALTER TABLE holds an exclusive lock on
  -- each table until the transaction ends, so no other session can write while they are off.
  alter table public.invoice_events disable trigger invoice_events_no_update_delete;
  alter table public.ai_calls disable trigger ai_calls_no_direct_delete;
  alter table public.invoice_approvals disable trigger invoice_approvals_no_update;
  alter table public.bank_verifications disable trigger bank_verifications_immutable;
  alter table public.approval_requests disable trigger approval_requests_immutable;
  alter table public.invoice_notes disable trigger invoice_notes_no_update;

  delete from public.tenants where id = p_tenant; -- everything else belongs to it and is deleted with it

  alter table public.invoice_events enable trigger invoice_events_no_update_delete;
  alter table public.ai_calls enable trigger ai_calls_no_direct_delete;
  alter table public.invoice_approvals enable trigger invoice_approvals_no_update;
  alter table public.bank_verifications enable trigger bank_verifications_immutable;
  alter table public.approval_requests enable trigger approval_requests_immutable;
  alter table public.invoice_notes enable trigger invoice_notes_no_update;

  return v_counts;
end;
$$;
revoke execute on function public.operator_purge_tenant(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.operator_purge_tenant(uuid, text, text, text, integer) to service_role;
