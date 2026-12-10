-- User A (admin of tenant A) must not read or write anything of tenant B.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Runs a statement as the current role (so RLS applies) and returns the rows it changed.
create schema tests;
grant usage on schema tests to authenticated;
create function tests.rows_updated(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function tests.rows_updated(text) to authenticated;

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'iso_a@example.test'),
  ('aaaaaaaa-0000-4000-8000-0000000000b1', 'iso_b@example.test');
insert into public.tenants (id, name, slug) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'Tenant A', 'iso-a'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Tenant B', 'iso-b');
insert into public.memberships (user_id, tenant_id, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('aaaaaaaa-0000-4000-8000-0000000000b1', 'aaaaaaaa-0000-4000-8000-000000000002', 'admin');
insert into public.module_entitlements (tenant_id, module_key) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'ap'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'ap');
insert into public.connections (id, tenant_id, provider) values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-000000000001', 'xero'),
  ('aaaaaaaa-0000-4000-8000-0000000000c2', 'aaaaaaaa-0000-4000-8000-000000000002', 'xero');
insert into public.invoices (id, tenant_id, source) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload'),
  ('aaaaaaaa-0000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-000000000002', 'upload');
insert into public.invoice_events (tenant_id, invoice_id, actor_type, event_type) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'system', 'test'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-0000000000f2', 'system', 'test');

select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

-- Reads: tenant A is visible, tenant B is not, on every table.
select is((select count(*) from public.tenants where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own tenant');
select is((select count(*) from public.tenants where id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read tenant B');
select is((select count(*) from public.memberships where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own memberships');
select is((select count(*) from public.memberships where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B memberships');
select is((select count(*) from public.module_entitlements where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own entitlements');
select is((select count(*) from public.module_entitlements where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B entitlements');
select is((select count(*) from public.connections where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own connections');
select is((select count(*) from public.connections where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B connections');
select is((select count(*) from public.invoices where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own invoices');
select is((select count(*) from public.invoices where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B invoices');
select is((select count(*) from public.invoice_events where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001' and event_type <> 'module.entitlement_changed'), 1::bigint, 'A sees own events');
select is((select count(*) from public.invoice_events where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B events');
select is((select count(*) from public.tenant_settings where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1::bigint, 'A sees own settings');
select is((select count(*) from public.tenant_settings where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B settings');

-- Writes into tenant B.
select throws_ok(
  $$insert into public.invoices (tenant_id, source) values ('aaaaaaaa-0000-4000-8000-000000000002', 'upload')$$,
  '42501', null, 'A cannot insert an invoice into tenant B');
select is(
  tests.rows_updated($$update public.invoices set status = 'rejected' where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'$$),
  0::bigint, 'A cannot update B invoices');
select is(
  tests.rows_updated($$update public.tenant_settings set retention_days = 1 where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'$$),
  0::bigint, 'A cannot update B settings');
select throws_ok(
  $$delete from public.invoices where tenant_id = 'aaaaaaaa-0000-4000-8000-000000000002'$$,
  '42501', null, 'nobody can delete invoices through the API');
select throws_ok(
  $$select public.log_event('aaaaaaaa-0000-4000-8000-000000000002', null, 'test', '{}')$$,
  '42501', null, 'A cannot log an event into tenant B');

-- Privilege escalation attempts: tenancy tables are not writable by users at all.
select throws_ok(
  $$insert into public.memberships (user_id, tenant_id, role) values ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000002', 'admin')$$,
  '42501', null, 'A cannot add themselves to tenant B');
select throws_ok(
  $$update public.memberships set role = 'admin'$$,
  '42501', null, 'memberships cannot be updated by users');
select throws_ok(
  $$insert into public.tenants (name, slug) values ('Rogue', 'rogue')$$,
  '42501', null, 'users cannot create tenants');
select throws_ok(
  $$insert into public.module_entitlements (tenant_id, module_key) values ('aaaaaaaa-0000-4000-8000-000000000001', 'credit_control')$$,
  '42501', null, 'users cannot grant themselves a module');
select throws_ok(
  $$update public.connections set status = 'connected'$$,
  '42501', null, 'users cannot change connections');

select * from finish();
rollback;
