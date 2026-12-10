-- Database-level MFA: writes by admins/approvers and reads of connections and
-- tenant settings need an aal2 session.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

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

-- Gate: every permissive write policy for users has a restrictive aal2 partner.
select is(
  (select count(*) from pg_policies p
    where p.schemaname = 'public' and p.permissive = 'PERMISSIVE'
      and 'authenticated' = any (p.roles)
      and p.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      and not exists (
        select 1 from pg_policies r
         where r.schemaname = 'public' and r.tablename = p.tablename and r.permissive = 'RESTRICTIVE'
           and (r.cmd = p.cmd or r.cmd = 'ALL')
           and coalesce(r.qual, '') || coalesce(r.with_check, '') like '%is_aal2%')),
  0::bigint,
  'every user write policy is paired with a restrictive aal2 policy');

select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'connections'
                  and permissive = 'RESTRICTIVE' and cmd = 'SELECT' and qual like '%is_aal2%'),
          'connections reads require aal2');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tenant_settings'
                  and permissive = 'RESTRICTIVE' and cmd = 'SELECT' and qual like '%is_aal2%'),
          'tenant_settings reads require aal2');

insert into auth.users (id, email) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'mfa_admin@example.test'),
  ('eeeeeeee-0000-4000-8000-0000000000a2', 'mfa_approver@example.test'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'mfa_viewer@example.test');
insert into public.tenants (id, name, slug) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'MFA Tenant', 'mfa-tenant');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', 'admin'),
  ('eeeeeeee-0000-4000-8000-0000000000a2', 'eeeeeeee-0000-4000-8000-000000000001', 'approver'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'eeeeeeee-0000-4000-8000-000000000001', 'viewer');
insert into public.connections (tenant_id, provider) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'xero');
insert into public.invoices (id, tenant_id, source) values
  ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'upload');

-- Admin with password only (aal1)
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

select is((select count(*) from public.invoices), 0::bigint, 'aal1 admin cannot read invoices (two-step verification required)');
select is((select count(*) from public.connections), 0::bigint, 'aal1 admin cannot read connections');
select is((select count(*) from public.tenant_settings), 0::bigint, 'aal1 admin cannot read settings');
select throws_ok(
  $$insert into public.invoices (tenant_id, source) values ('eeeeeeee-0000-4000-8000-000000000001', 'upload')$$,
  '42501', null, 'aal1 admin cannot insert invoices');
select is(tests.rows_updated($$update public.invoices set status = 'rejected'$$), 0::bigint, 'aal1 admin cannot update invoices');
select is(tests.rows_updated($$update public.tenant_settings set retention_days = 30$$), 0::bigint, 'aal1 admin cannot update settings');
select throws_ok(
  $$select public.log_event('eeeeeeee-0000-4000-8000-000000000001', null, 'x', '{}')$$,
  '42501', null, 'aal1 admin cannot write audit events');

-- A token with no aal claim at all is treated as aal1.
reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.connections), 0::bigint, 'missing aal claim cannot read connections');

-- Approver with password only (aal1)
reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select throws_ok(
  $$insert into public.invoices (tenant_id, source) values ('eeeeeeee-0000-4000-8000-000000000001', 'upload')$$,
  '42501', null, 'aal1 approver cannot insert invoices');
select is(tests.rows_updated($$update public.invoices set status = 'rejected'$$), 0::bigint, 'aal1 approver cannot update invoices');

-- Viewer with password only (aal1): reads of invoices yes, connections and settings no.
reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is((select count(*) from public.invoices), 0::bigint, 'aal1 viewer cannot read invoices (viewers enrol too)');
select is((select count(*) from public.connections), 0::bigint, 'aal1 viewer cannot read connections');
select is((select count(*) from public.tenant_settings), 0::bigint, 'aal1 viewer cannot read settings');

-- Same users after a second factor (aal2)
reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.connections), 1::bigint, 'aal2 viewer can read connections');
select is((select count(*) from public.tenant_settings), 1::bigint, 'aal2 viewer can read settings');

reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select lives_ok(
  $$insert into public.invoices (tenant_id, source) values ('eeeeeeee-0000-4000-8000-000000000001', 'upload')$$,
  'aal2 approver can insert invoices');
select is(tests.rows_updated($$update public.invoices set nominal_suggested = '7400' where id = 'eeeeeeee-0000-4000-8000-0000000000f1'$$),
  1::bigint, 'aal2 approver can update invoices');
select lives_ok(
  $$select public.log_event('eeeeeeee-0000-4000-8000-000000000001', null, 'xero.connected', '{"summary":"x"}')$$,
  'aal2 approver can write audit events');

reset role;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is(tests.rows_updated($$update public.tenant_settings set retention_days = 30$$), 1::bigint, 'aal2 admin can update settings');

select * from finish();
rollback;
