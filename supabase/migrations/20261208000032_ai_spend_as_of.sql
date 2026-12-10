-- ai_reserve_spend gains an optional "as of" time (p_as_of), so the spending-limit tests can be exact and
-- never depend on earlier runs. The app never passes it, so in production the limit is unchanged: the
-- rolling 24 hours up to now, plus every live reservation.
--
-- Without p_as_of the function behaves exactly as before (every call since 24 hours ago, every live
-- reservation): no upper bound, so a call recorded a moment after this transaction began still counts.
-- With p_as_of, the window is the 24 hours up to p_as_of, only reservations alive at p_as_of count, and a new
-- reservation expires relative to p_as_of. A test using a time far in the future therefore sees exactly its
-- own reservations and nothing else. Removing expired reservations still uses the real clock, so a test can
-- never remove a live reservation of the running app.

drop function public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer);
create function public.ai_reserve_spend(p_tenant uuid, p_estimate numeric, p_global_cap numeric, p_tenant_cap numeric,
                                        p_ttl_seconds integer default 900, p_as_of timestamptz default null)
returns table (reservation_id uuid, blocked_by text, spent_usd numeric)
language plpgsql
set search_path = ''
as $$
declare
  v_now    timestamptz := coalesce(p_as_of, now());
  v_since  timestamptz := coalesce(p_as_of, now()) - interval '24 hours';
  v_global numeric;
  v_tenant numeric;
  v_id     uuid;
begin
  if p_estimate is null or p_estimate < 0 or p_global_cap is null or p_global_cap <= 0 or p_tenant_cap is null or p_tenant_cap <= 0 then
    raise exception 'invalid spending limit arguments' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('clearpost.ai_spend'));
  delete from public.ai_spend_reservations where expires_at < now();

  select coalesce(sum(c.cost_usd), 0) into v_global from public.ai_calls c
   where c.created_at > v_since and (p_as_of is null or c.created_at <= p_as_of);
  v_global := v_global + coalesce((select sum(r.amount_usd) from public.ai_spend_reservations r where p_as_of is null or r.expires_at >= p_as_of), 0);
  if v_global + p_estimate > p_global_cap then
    return query select null::uuid, 'global'::text, v_global;
    return;
  end if;

  select coalesce(sum(c.cost_usd), 0) into v_tenant from public.ai_calls c
   where c.tenant_id = p_tenant and c.created_at > v_since and (p_as_of is null or c.created_at <= p_as_of);
  v_tenant := v_tenant + coalesce((select sum(r.amount_usd) from public.ai_spend_reservations r
                                   where r.tenant_id = p_tenant and (p_as_of is null or r.expires_at >= p_as_of)), 0);
  if v_tenant + p_estimate > p_tenant_cap then
    return query select null::uuid, 'tenant'::text, v_tenant;
    return;
  end if;

  insert into public.ai_spend_reservations (tenant_id, amount_usd, expires_at)
  values (p_tenant, p_estimate, v_now + make_interval(secs => p_ttl_seconds))
  returning id into v_id;
  return query select v_id, null::text, v_global;
end;
$$;
revoke execute on function public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer, timestamptz) to service_role;
