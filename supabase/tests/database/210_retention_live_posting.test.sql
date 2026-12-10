-- Week 4 stage A (migration 0034): the live posting switch is operator-only and audited; the retention
-- record (file_deleted_at) is the server's alone. Each test name says what is attempted and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

insert into auth.users (id, email) values ('cccccccc-0000-4000-8000-0000000000a1', 'live_admin@example.test');
insert into public.tenants (id, name, slug) values ('cccccccc-0000-4000-8000-000000000001', 'Live A', 'live-a');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values ('cccccccc-0000-4000-8000-0000000000a1', 'cccccccc-0000-4000-8000-000000000001', 'admin');
insert into public.invoices (id, tenant_id, source, status, file_path) values
  ('cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-000000000001', 'upload', 'needs_review', 'cccccccc-0000-4000-8000-000000000001/cccccccc-0000-4000-8000-0000000000f1');

select is((select live_posting_enabled from public.tenants where id = 'cccccccc-0000-4000-8000-000000000001'), false, 'a new tenant has live posting OFF');
select ok(not has_function_privilege('authenticated', 'public.set_live_posting(uuid, boolean, text, text)', 'execute'), 'signed-in users cannot run set_live_posting');
select ok(not has_function_privilege('anon', 'public.set_live_posting(uuid, boolean, text, text)', 'execute'), 'anonymous users cannot run set_live_posting');
select ok(has_function_privilege('service_role', 'public.set_live_posting(uuid, boolean, text, text)', 'execute'), 'the service role (operator script) can run set_live_posting');
select ok(not has_column_privilege('authenticated', 'public.tenants', 'live_posting_enabled', 'update'), 'signed-in users have no update on tenants.live_posting_enabled');

-- ================================================================== a tenant admin tries
set local role authenticated;
select tests.as_user('cccccccc-0000-4000-8000-0000000000a1');
select is((select live_posting_enabled from public.tenants where id = 'cccccccc-0000-4000-8000-000000000001'), false, 'admin: can see the switch is off');
select throws_ok($$select public.set_live_posting('cccccccc-0000-4000-8000-000000000001', true, 'me', 'because')$$, '42501', null, 'admin: turn live posting on via the function -> REFUSED');
select throws_ok($$update public.tenants set live_posting_enabled = true where id = 'cccccccc-0000-4000-8000-000000000001'$$, '42501', null, 'admin: turn live posting on directly -> REFUSED');
select throws_ok($$update public.invoices set file_deleted_at = now() where id = 'cccccccc-0000-4000-8000-0000000000f1'$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'admin: mark a file deleted -> REFUSED');
select throws_ok($$insert into public.invoices (id, tenant_id, source, file_deleted_at) values ('cccccccc-0000-4000-8000-0000000000f2', 'cccccccc-0000-4000-8000-000000000001', 'upload', now())$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'admin: create an invoice already marked deleted -> REFUSED');
reset role;

-- ================================================================== the operator
select throws_ok($$select public.set_live_posting('cccccccc-0000-4000-8000-000000000001', true, '  ', 'because')$$, '22023', 'Name the operator making the change.', 'operator: no name -> REFUSED');
select throws_ok($$select public.set_live_posting('cccccccc-0000-4000-8000-000000000001', true, 'Sam', '')$$, '22023', 'Give a reason for the change.', 'operator: no reason -> REFUSED');
select is(public.set_live_posting('cccccccc-0000-4000-8000-000000000001', true, 'Sam', 'pilot go-live agreed'), 'on', 'operator: turn on -> on');
select is((select live_posting_enabled from public.tenants where id = 'cccccccc-0000-4000-8000-000000000001'), true, '...the switch is on');
select is(public.set_live_posting('cccccccc-0000-4000-8000-000000000001', true, 'Sam', 'again'), 'already on', 'operator: turn on again -> already on, no change');
select is(public.set_live_posting('cccccccc-0000-4000-8000-000000000001', false, 'Sam', 'paused'), 'off', 'operator: turn off -> off');
select results_eq(
  $$select detail->>'operator', detail->>'reason', (detail->>'enabled')::boolean, actor_type::text from public.invoice_events
    where tenant_id = 'cccccccc-0000-4000-8000-000000000001' and event_type = 'tenant.live_posting_changed' order by created_at, id$$,
  $$values ('Sam', 'pilot go-live agreed', true, 'system'), ('Sam', 'paused', false, 'system')$$,
  'each real change is audited with operator and reason; the no-op is not');

select * from finish();
rollback;
