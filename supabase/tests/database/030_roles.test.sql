-- Role limits inside one tenant: admin, approver, viewer.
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
  ('bbbbbbbb-0000-4000-8000-0000000000a1', 'role_admin@example.test'),
  ('bbbbbbbb-0000-4000-8000-0000000000a2', 'role_approver@example.test'),
  ('bbbbbbbb-0000-4000-8000-0000000000a3', 'role_viewer@example.test');
insert into public.tenants (id, name, slug) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'Role Tenant', 'role-tenant');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('bbbbbbbb-0000-4000-8000-0000000000a1', 'bbbbbbbb-0000-4000-8000-000000000001', 'admin'),
  ('bbbbbbbb-0000-4000-8000-0000000000a2', 'bbbbbbbb-0000-4000-8000-000000000001', 'approver'),
  ('bbbbbbbb-0000-4000-8000-0000000000a3', 'bbbbbbbb-0000-4000-8000-000000000001', 'viewer');
insert into public.invoices (id, tenant_id, source, status, checked_at) values
  ('bbbbbbbb-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload', 'ready', now()); -- as the server: a checked invoice, ready for approval
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values ('bbbbbbbb-0000-4000-8000-0000000000e1', 'bbbbbbbb-0000-4000-8000-000000000001', 'x-roles', 'Roles Supplier Ltd');
update public.invoices set supplier_id = 'bbbbbbbb-0000-4000-8000-0000000000e1', nominal_suggested = '5010' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1';

-- Viewer
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select is((select count(*) from public.invoices), 1::bigint, 'viewer can read invoices');
select is((select count(*) from public.memberships), 1::bigint, 'viewer sees only their own membership');
select throws_ok(
  $$insert into public.invoices (tenant_id, source) values ('bbbbbbbb-0000-4000-8000-000000000001', 'upload')$$,
  '42501', null, 'viewer cannot insert an invoice');
select is(
  tests.rows_updated($$update public.invoices set status = 'rejected'$$),
  0::bigint, 'viewer cannot update an invoice');
select is(
  tests.rows_updated($$update public.tenant_settings set retention_days = 30$$),
  0::bigint, 'viewer cannot change settings');
select throws_ok(
  $$select public.log_event('bbbbbbbb-0000-4000-8000-000000000001', null, 'test', '{}')$$,
  '42501', null, 'viewer cannot write audit events');

-- Approver
reset role;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select lives_ok(
  $$insert into public.invoices (tenant_id, source) values ('bbbbbbbb-0000-4000-8000-000000000001', 'upload')$$,
  'approver can insert an invoice');
select is(
  tests.rows_updated($$update public.invoices set nominal_suggested = '5010' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$),
  1::bigint, 'approver can update an invoice (its coding; unchanged here, so they are not recorded as its coder)');
select lives_ok(
  $$select public.approve_invoice('bbbbbbbb-0000-4000-8000-0000000000f1', null, false)$$,
  'approver can approve as themselves, through approve_invoice');
select is((select approver_id from public.invoices where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'), 'bbbbbbbb-0000-4000-8000-0000000000a2'::uuid, 'the approver recorded is the signed-in user');
select throws_ok(
  $$update public.invoices set approver_id = 'bbbbbbbb-0000-4000-8000-0000000000a1' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'approver cannot record someone else as the approver');
select throws_ok(
  $$update public.invoices set posted_at = now(), xero_invoice_id = 'x' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'users cannot set posting fields');
select is(
  tests.rows_updated($$update public.tenant_settings set retention_days = 30$$),
  0::bigint, 'approver cannot change settings');

-- Admin
reset role;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select is((select count(*) from public.memberships), 3::bigint, 'admin sees all memberships of the tenant');
select is(
  tests.rows_updated($$update public.tenant_settings set retention_days = 30$$),
  1::bigint, 'admin can change settings');

select * from finish();
rollback;
