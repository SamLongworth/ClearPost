-- Migration 0021: atomic AI spending reservations (global and per tenant), recorded estimates, and
-- invoices.currency with no silent default.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.tenants (id, name, slug) values
  ('22222222-0000-4000-8000-000000000001', 'Spend A', 'spend-a'),
  ('22222222-0000-4000-8000-000000000002', 'Spend B', 'spend-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable

-- Structure and privileges ------------------------------------------------------------------
select has_table('public', 'ai_spend_reservations', 'reservations table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.ai_spend_reservations'::regclass), 'reservations have RLS enabled');
select is((select count(*) from pg_policies where schemaname = 'public' and tablename = 'ai_spend_reservations'), 0::bigint, 'reservations have no policies');
select ok(not has_table_privilege('authenticated', 'public.ai_spend_reservations', 'select'), 'authenticated cannot read reservations');
select ok(not has_table_privilege('anon', 'public.ai_spend_reservations', 'select'), 'anon cannot read reservations');
select ok(not has_table_privilege('authenticated', 'public.ai_spend_reservations', 'insert'), 'authenticated cannot add reservations');

select ok(not has_function_privilege('authenticated', 'public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer, timestamptz)', 'execute'), 'authenticated cannot reserve spend');
select ok(not has_function_privilege('anon', 'public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer, timestamptz)', 'execute'), 'anon cannot reserve spend');
select ok(has_function_privilege('service_role', 'public.ai_reserve_spend(uuid, numeric, numeric, numeric, integer, timestamptz)', 'execute'), 'service_role can reserve spend');
select ok(not has_function_privilege('authenticated', 'public.ai_release_spend(uuid)', 'execute'), 'authenticated cannot release spend');
select ok(not has_function_privilege('authenticated', 'public.ai_record_calls(jsonb, uuid[])', 'execute'), 'authenticated cannot record calls');
select ok(not has_function_privilege('anon', 'public.ai_record_calls(jsonb, uuid[])', 'execute'), 'anon cannot record calls');
select ok(has_function_privilege('service_role', 'public.ai_record_calls(jsonb, uuid[])', 'execute'), 'service_role can record calls');

select has_column('public', 'ai_calls', 'cost_is_estimate', 'ai_calls records whether a cost is an estimate');
select col_default_is('public', 'ai_calls', 'cost_is_estimate', 'false', 'cost_is_estimate defaults to false');
select col_is_null('public', 'invoices', 'currency', 'invoices.currency may be null (never assumed)');
select col_hasnt_default('public', 'invoices', 'currency', 'invoices.currency has no GBP default');

-- Reservation logic --------------------------------------------------------------------------
create temporary table t_res (name text primary key, id uuid, blocked text);

-- Tenant limit $1: two reservations of $0.40 fit, the third does not. The global limit is not reached.
insert into t_res select 'a1', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.4, 1000000, 1);
insert into t_res select 'a2', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.4, 1000000, 1);
insert into t_res select 'a3', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.4, 1000000, 1);
select ok((select id is not null and blocked is null from t_res where name = 'a1'), 'first reservation within the tenant limit succeeds');
select ok((select id is not null from t_res where name = 'a2'), 'second reservation within the tenant limit succeeds');
select ok((select id is null and blocked = 'tenant' from t_res where name = 'a3'), 'a reservation that would pass the tenant limit is refused, naming the tenant limit');

-- Another tenant has its own limit.
insert into t_res select 'b1', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000002', 0.4, 1000000, 1);
select ok((select id is not null from t_res where name = 'b1'), 'tenant B is not blocked by tenant A spending');

-- The global limit counts every tenant's spend and reservations: set it just above the current total.
insert into t_res select 'g1', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000002', 0.2,
  (select coalesce((select sum(cost_usd) from public.ai_calls where created_at > now() - interval '24 hours'), 0)
        + coalesce((select sum(amount_usd) from public.ai_spend_reservations), 0) + 0.1), 1000000);
select ok((select id is null and blocked = 'global' from t_res where name = 'g1'), 'a reservation that would pass the global limit is refused, naming the global limit');

-- Recording calls releases their reservations in the same transaction, and the recorded cost counts.
select is(public.ai_record_calls(
  jsonb_build_array(jsonb_build_object('tenant_id', '22222222-0000-4000-8000-000000000001', 'invoice_id', null, 'purpose', 'extract', 'model', 'claude-haiku-5-5',
    'input_tokens', 0, 'output_tokens', 0, 'cache_read_tokens', 0, 'cache_write_tokens', 0, 'latency_ms', 0, 'cost_usd', 0.5, 'usd_gbp_rate', 0.79,
    'cost_pence', 39.5, 'outcome', 'error', 'cost_is_estimate', true)),
  array[(select id from t_res where name = 'a1'), (select id from t_res where name = 'a2')]), 1, 'ai_record_calls inserts the rows');
select is((select count(*) from public.ai_spend_reservations where tenant_id = '22222222-0000-4000-8000-000000000001'), 0::bigint, 'recorded calls release their reservations');
select ok((select cost_is_estimate from public.ai_calls where tenant_id = '22222222-0000-4000-8000-000000000001'), 'an estimated cost is recorded as an estimate');
select ok((select response_model is null and stop_reason is null from public.ai_calls where tenant_id = '22222222-0000-4000-8000-000000000001'), 'a call with no reply has no reply model or stop reason');

-- Migration 0022: the model that answered and its stop reason are recorded as sent.
select has_column('public', 'ai_calls', 'response_model', 'ai_calls records the model that answered');
select has_column('public', 'ai_calls', 'stop_reason', 'ai_calls records the stop reason');
select is(public.ai_record_calls(
  jsonb_build_array(jsonb_build_object('tenant_id', '22222222-0000-4000-8000-000000000002', 'invoice_id', null, 'purpose', 'extract', 'model', 'claude-haiku-5-5',
    'input_tokens', 10, 'output_tokens', 5, 'cache_read_tokens', 0, 'cache_write_tokens', 0, 'latency_ms', 1, 'cost_usd', 0, 'usd_gbp_rate', 0.79,
    'cost_pence', 0, 'outcome', 'ok', 'response_model', 'claude-haiku-5-5', 'stop_reason', 'end_turn')), '{}'), 1, 'ai_record_calls accepts reply model and stop reason');
select ok((select response_model = 'claude-haiku-5-5' and stop_reason = 'end_turn' from public.ai_calls where tenant_id = '22222222-0000-4000-8000-000000000002' and outcome = 'ok'), 'reply model and stop reason are stored');
select throws_ok($$insert into public.ai_calls (tenant_id, purpose, model, input_tokens, output_tokens, latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome, stop_reason)
  values ('22222222-0000-4000-8000-000000000002', 'extract', 'm', 0, 0, 0, 0, 0.79, 0, 'ok', repeat('x', 40))$$, '23514', null, 'an oversized stop reason is refused');
insert into t_res select 'a4', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.4, 1000000, 1);
insert into t_res select 'a5', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.4, 1000000, 1);
select ok((select id is not null from t_res where name = 'a4'), 'after recording $0.50, $0.40 more fits under $1');
select ok((select id is null and blocked = 'tenant' from t_res where name = 'a5'), 'recorded spend counts towards the limit');

-- Releasing a reservation frees it.
select public.ai_release_spend((select id from t_res where name = 'a4'));
select is((select count(*) from public.ai_spend_reservations where id = (select id from t_res where name = 'a4')), 0::bigint, 'a released reservation is gone');

-- Expired reservations (a worker that died mid-call) stop counting.
insert into public.ai_spend_reservations (tenant_id, amount_usd, expires_at) values ('22222222-0000-4000-8000-000000000002', 999, now() - interval '1 second');
insert into t_res select 'b2', reservation_id, blocked_by from public.ai_reserve_spend('22222222-0000-4000-8000-000000000002', 0.4, 1000000, 1);
select ok((select id is not null from t_res where name = 'b2'), 'an expired reservation no longer blocks spending');
select is((select count(*) from public.ai_spend_reservations where amount_usd = 999), 0::bigint, 'expired reservations are cleared');

-- Bad arguments are refused, never treated as "no limit".
select throws_ok($$select * from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.1, 0, 1)$$, '22023', null, 'a zero global limit is refused');
select throws_ok($$select * from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', 0.1, 1, null)$$, '22023', null, 'a missing tenant limit is refused');
select throws_ok($$select * from public.ai_reserve_spend('22222222-0000-4000-8000-000000000001', -1, 1, 1)$$, '22023', null, 'a negative estimate is refused');

select * from finish();
rollback;
