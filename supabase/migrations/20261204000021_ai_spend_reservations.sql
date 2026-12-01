-- Atomic AI spending limits (global and per tenant), recorded estimates, and no silent GBP default.

-- 1. ai_calls: mark rows whose cost is a worst-case estimate (the call returned nothing but may have been
--    billed), and index the time column so the rolling 24-hour sums are cheap.
alter table public.ai_calls add column cost_is_estimate boolean not null default false;
create index ai_calls_created_idx on public.ai_calls (created_at desc);

-- 2. Reservations: money set aside for calls that are in flight. A worker reserves BEFORE calling the
--    model and the reservation is released when the call is recorded in ai_calls (in one transaction).
--    Reservations expire, so a worker that dies mid-call cannot hold money forever.
create table public.ai_spend_reservations (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  amount_usd numeric(12,6) not null check (amount_usd >= 0),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null
);
create index ai_spend_reservations_tenant_idx on public.ai_spend_reservations (tenant_id);

alter table public.ai_spend_reservations enable row level security;
-- No policies and no grants: only server code (service role) uses this table, through the functions below.
revoke all on public.ai_spend_reservations from anon, authenticated;

-- Check both limits and reserve, atomically. A transaction-scoped advisory lock serialises every
-- reservation, so two workers cannot both pass the check against the same total.
-- Returns the reservation id, or null with the limit that blocked it.
create function public.ai_reserve_spend(
  p_tenant      uuid,
  p_estimate    numeric,
  p_global_cap  numeric,
  p_tenant_cap  numeric,
  p_ttl_seconds integer default 900
)
returns table (reservation_id uuid, blocked_by text, spent_usd numeric)
language plpgsql
set search_path = ''
as $$
declare
  v_since  timestamptz := now() - interval '24 hours';
  v_global numeric;
  v_tenant numeric;
  v_id     uuid;
begin
  if p_estimate is null or p_estimate < 0 or p_global_cap is null or p_global_cap <= 0 or p_tenant_cap is null or p_tenant_cap <= 0 then
    raise exception 'invalid spending limit arguments' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('clearpost.ai_spend'));
  delete from public.ai_spend_reservations where expires_at < now();

  select coalesce(sum(c.cost_usd), 0) into v_global from public.ai_calls c where c.created_at > v_since;
  v_global := v_global + coalesce((select sum(r.amount_usd) from public.ai_spend_reservations r), 0);
  if v_global + p_estimate > p_global_cap then
    return query select null::uuid, 'global'::text, v_global;
    return;
  end if;

  select coalesce(sum(c.cost_usd), 0) into v_tenant from public.ai_calls c where c.tenant_id = p_tenant and c.created_at > v_since;
  v_tenant := v_tenant + coalesce((select sum(r.amount_usd) from public.ai_spend_reservations r where r.tenant_id = p_tenant), 0);
  if v_tenant + p_estimate > p_tenant_cap then
    return query select null::uuid, 'tenant'::text, v_tenant;
    return;
  end if;

  insert into public.ai_spend_reservations (tenant_id, amount_usd, expires_at)
  values (p_tenant, p_estimate, now() + make_interval(secs => p_ttl_seconds))
  returning id into v_id;
  return query select v_id, null::text, v_global;
end;
$$;

-- Release a reservation whose call was certainly not charged (for example an error response).
create function public.ai_release_spend(p_reservation uuid)
returns void
language sql
set search_path = ''
as $$
  delete from public.ai_spend_reservations where id = p_reservation;
$$;

-- Record calls and release their reservations in ONE transaction, so spend is never counted twice
-- or dropped between the two.
create function public.ai_record_calls(p_rows jsonb, p_reservations uuid[])
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.ai_calls (
    tenant_id, invoice_id, purpose, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome, cost_is_estimate
  )
  select r.tenant_id, r.invoice_id, r.purpose, r.model, r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens,
         r.latency_ms, r.cost_usd, r.usd_gbp_rate, r.cost_pence, r.outcome, coalesce(r.cost_is_estimate, false)
  from jsonb_to_recordset(p_rows) as r(
    tenant_id uuid, invoice_id uuid, purpose text, model text, input_tokens integer, output_tokens integer,
    cache_read_tokens integer, cache_write_tokens integer, latency_ms integer, cost_usd numeric, usd_gbp_rate numeric,
    cost_pence numeric, outcome text, cost_is_estimate boolean
  );
  get diagnostics v_count = row_count;
  delete from public.ai_spend_reservations where id = any (coalesce(p_reservations, '{}'));
  return v_count;
end;
$$;

revoke execute on function public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer) from public, anon, authenticated;
revoke execute on function public.ai_release_spend(uuid) from public, anon, authenticated;
revoke execute on function public.ai_record_calls(jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer) to service_role;
grant execute on function public.ai_release_spend(uuid) to service_role;
grant execute on function public.ai_record_calls(jsonb, uuid[]) to service_role;

-- 3. Currency is no longer silently GBP. An invoice whose currency is not printed or not read stays null,
--    and the checks engine treats that as needing review.
alter table public.invoices alter column currency drop default;
alter table public.invoices alter column currency drop not null;

-- Upload rate limit: counts recent invoice.uploaded events per tenant and per user.
create index if not exists invoice_events_uploads_idx
  on public.invoice_events (tenant_id, created_at desc, actor_id)
  where event_type = 'invoice.uploaded';
