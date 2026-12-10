-- The audit log: select only, written through log_event(), never altered.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('cccccccc-0000-4000-8000-0000000000a1', 'ev_admin@example.test'),
  ('cccccccc-0000-4000-8000-0000000000a2', 'ev_approver@example.test'),
  ('cccccccc-0000-4000-8000-0000000000a3', 'ev_viewer@example.test'),
  ('cccccccc-0000-4000-8000-0000000000b1', 'ev_other@example.test');
insert into public.tenants (id, name, slug) values
  ('cccccccc-0000-4000-8000-000000000001', 'Events A', 'ev-a'),
  ('cccccccc-0000-4000-8000-000000000002', 'Events B', 'ev-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('cccccccc-0000-4000-8000-0000000000a1', 'cccccccc-0000-4000-8000-000000000001', 'admin'),
  ('cccccccc-0000-4000-8000-0000000000a2', 'cccccccc-0000-4000-8000-000000000001', 'approver'),
  ('cccccccc-0000-4000-8000-0000000000a3', 'cccccccc-0000-4000-8000-000000000001', 'viewer'),
  ('cccccccc-0000-4000-8000-0000000000b1', 'cccccccc-0000-4000-8000-000000000002', 'admin');
insert into public.invoices (id, tenant_id, source) values
  ('cccccccc-0000-4000-8000-0000000000f1', 'cccccccc-0000-4000-8000-000000000001', 'upload'),
  ('cccccccc-0000-4000-8000-0000000000f2', 'cccccccc-0000-4000-8000-000000000002', 'upload');
insert into public.invoice_events (tenant_id, invoice_id, actor_type, event_type) values
  ('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'system', 'seeded');

-- Immutability holds even for the table owner and the service role.
select throws_ok(
  $$update public.invoice_events set event_type = 'tampered'$$,
  '23001', null, 'update is blocked, even for the owner');
select throws_ok(
  $$delete from public.invoice_events$$,
  '23001', null, 'delete is blocked, even for the owner');
select throws_ok(
  $$truncate public.invoice_events$$,
  '23001', null, 'truncate is blocked, even for the owner');
select ok(not has_table_privilege('service_role', 'public.invoice_events', 'update'), 'service_role has no UPDATE on invoice_events');
select ok(not has_table_privilege('service_role', 'public.invoice_events', 'delete'), 'service_role has no DELETE on invoice_events');
select ok(not has_table_privilege('service_role', 'public.invoice_events', 'truncate'), 'service_role has no TRUNCATE on invoice_events');
select ok(has_table_privilege('service_role', 'public.invoice_events', 'insert'), 'service_role can insert system events');

-- Approver
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select is((select count(*) from public.invoice_events where event_type <> 'module.entitlement_changed'), 1::bigint, 'member can read their tenant events');

select throws_ok(
  $$insert into public.invoice_events (tenant_id, actor_type, actor_id, event_type)
    values ('cccccccc-0000-4000-8000-000000000001', 'user', 'cccccccc-0000-4000-8000-0000000000a2', 'direct')$$,
  '42501', null, 'member cannot insert an event directly, even as themselves');
select throws_ok(
  $$insert into public.invoice_events (tenant_id, actor_type, actor_id, event_type)
    values ('cccccccc-0000-4000-8000-000000000001', 'user', 'cccccccc-0000-4000-8000-0000000000a1', 'spoofed')$$,
  '42501', null, 'member cannot insert an event as another user');
select throws_ok(
  $$update public.invoice_events set event_type = 'tampered'$$,
  '42501', null, 'member cannot update events');
select throws_ok(
  $$delete from public.invoice_events$$,
  '42501', null, 'member cannot delete events');

select lives_ok(
  $$select public.log_event('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f1', 'invoice.coding_changed',
      '{"actor_id":"cccccccc-0000-4000-8000-0000000000a1"}')$$,
  'approver can log an event through log_event');
select is(
  (select actor_id from public.invoice_events where event_type = 'invoice.coding_changed'),
  'cccccccc-0000-4000-8000-0000000000a2'::uuid,
  'the actor is the signed-in user, whatever the detail says');
select is(
  (select actor_type::text from public.invoice_events where event_type = 'invoice.coding_changed'),
  'user', 'log_event records actor_type user');
select throws_ok(
  $$select public.log_event('cccccccc-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-0000000000f2', 'x', '{}')$$,
  '42501', null, 'log_event rejects an invoice from another tenant');

-- Viewer
reset role;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select throws_ok(
  $$select public.log_event('cccccccc-0000-4000-8000-000000000001', null, 'x', '{}')$$,
  '42501', null, 'viewer cannot log events');

-- Other tenant's user
reset role;
select set_config('request.jwt.claims', '{"sub":"cccccccc-0000-4000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.invoice_events where tenant_id = 'cccccccc-0000-4000-8000-000000000001'), 0::bigint, 'another tenant cannot read these events');
select throws_ok(
  $$select public.log_event('cccccccc-0000-4000-8000-000000000001', null, 'x', '{}')$$,
  '42501', null, 'another tenant cannot log into these events');

-- Signed out
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok(
  $$select public.log_event('cccccccc-0000-4000-8000-000000000001', null, 'x', '{}')$$,
  '42501', null, 'anon cannot call log_event');
select throws_ok(
  $$select count(*) from public.invoice_events$$,
  '42501', null, 'anon cannot read events');

select * from finish();
rollback;
