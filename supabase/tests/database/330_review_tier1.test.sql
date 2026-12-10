-- Migration 0049 (end-to-end review, Tier 1). Findings 3 (the audit allowed list) and 5 (figure edits and coding
-- rules) are also covered in tests 130, 100 and 320; this file covers the rest.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on function tests.as_user(uuid) to authenticated;

insert into auth.users (id, email, raw_app_meta_data) values
  ('33000000-0000-4000-8000-0000000000a1', 't1_admin_a@example.test', '{}'),
  ('33000000-0000-4000-8000-0000000000b1', 't1_admin_b@example.test', '{}'),
  ('33000000-0000-4000-8000-0000000000c1', 't1_shared@example.test', '{"needs_password": true}'),
  ('33000000-0000-4000-8000-0000000000d1', 't1_only_a@example.test', '{}'),
  ('33000000-0000-4000-8000-0000000000e1', 't1_approver@example.test', '{}');
insert into public.tenants (id, name, slug) values
  ('33000000-0000-4000-8000-000000000001', 'Tier1 A', 't1-a'),
  ('33000000-0000-4000-8000-000000000002', 'Tier1 B', 't1-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing;
insert into public.memberships (user_id, tenant_id, role) values
  ('33000000-0000-4000-8000-0000000000a1', '33000000-0000-4000-8000-000000000001', 'admin'),
  ('33000000-0000-4000-8000-0000000000b1', '33000000-0000-4000-8000-000000000002', 'admin'),
  ('33000000-0000-4000-8000-0000000000c1', '33000000-0000-4000-8000-000000000001', 'viewer'),
  ('33000000-0000-4000-8000-0000000000c1', '33000000-0000-4000-8000-000000000002', 'budget_holder'),
  ('33000000-0000-4000-8000-0000000000d1', '33000000-0000-4000-8000-000000000001', 'viewer'),
  ('33000000-0000-4000-8000-0000000000e1', '33000000-0000-4000-8000-000000000001', 'approver');
insert into public.invoices (id, tenant_id, source, status, checked_at, invoice_number, nominal_suggested, coding_source, coding_confidence) values
  ('33000000-0000-4000-8000-0000000000f1', '33000000-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'inv/2026-001 a', '5000', 'ai', 60);

-- ================================================================== 1. the "needs a password" flag is the server's
set local role authenticated;
select tests.as_user('33000000-0000-4000-8000-0000000000a1');
select is((select invited_pending from public.tenant_members_admin('33000000-0000-4000-8000-000000000001') where user_id = '33000000-0000-4000-8000-0000000000c1'), true,
  'the Team page reads the flag from app_metadata (the server''s)');
reset role;
update auth.users set raw_app_meta_data = '{}', raw_user_meta_data = '{"needs_password": true}' where id = '33000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select tests.as_user('33000000-0000-4000-8000-0000000000a1');
select is((select invited_pending from public.tenant_members_admin('33000000-0000-4000-8000-000000000001') where user_id = '33000000-0000-4000-8000-0000000000c1'), false,
  '...and ignores the same flag in user_metadata (which the person can write themselves)');

-- ================================================================== 4. no renaming people in other organisations
select throws_ok($$select public.set_member_name('33000000-0000-4000-8000-000000000001', '33000000-0000-4000-8000-0000000000c1', 'Finance Director')$$,
  '22023', 'That person also belongs to another organisation, so their name can only be changed by Clearpost.',
  'admin of A: rename someone who is also in B -> REFUSED');
select lives_ok($$select public.set_member_name('33000000-0000-4000-8000-000000000001', '33000000-0000-4000-8000-0000000000d1', 'Dana (A only)')$$,
  'admin of A: rename someone who belongs only to A -> ALLOWED');
reset role;
select is(public.member_name('33000000-0000-4000-8000-0000000000c1'), 't1_shared', 'the shared person''s name is unchanged everywhere');
-- An admin of both organisations may rename them.
insert into public.memberships (user_id, tenant_id, role) values ('33000000-0000-4000-8000-0000000000a1', '33000000-0000-4000-8000-000000000002', 'admin');
set local role authenticated;
select tests.as_user('33000000-0000-4000-8000-0000000000a1');
select lives_ok($$select public.set_member_name('33000000-0000-4000-8000-000000000001', '33000000-0000-4000-8000-0000000000c1', 'Sam Shared')$$,
  'an admin of every organisation the person belongs to -> ALLOWED');

-- ================================================================== 6. coding chosen by a person is kept
select tests.as_user('33000000-0000-4000-8000-0000000000e1');
update public.invoices set nominal_suggested = '7400' where id = '33000000-0000-4000-8000-0000000000f1';
reset role;
select results_eq($$select coding_source, coding_confidence::int, coded_by from public.invoices where id = '33000000-0000-4000-8000-0000000000f1'$$,
  $$values ('manual'::text, 100, '33000000-0000-4000-8000-0000000000e1'::uuid)$$,
  'a person''s coding is recorded as manual (kept by later checks), and they are recorded as its coder');

-- ================================================================== 7. the invoice number as the duplicate check compares it
select is((select invoice_number_norm from public.invoices where id = '33000000-0000-4000-8000-0000000000f1'), 'INV2026001A',
  'invoice_number_norm: upper case, letters and digits only (lib/checks/engine.ts normNumber)');
select ok(exists (select 1 from pg_indexes where indexname = 'invoices_number_norm_idx'), 'it is indexed');

select * from finish();
rollback;
