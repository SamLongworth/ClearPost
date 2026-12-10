-- Migration 0044: names set by admins only; team changes authorised and audited; no self-promotion, no
-- self-removal, never zero admins. Each test name says who does what, and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  ('abcdabcd-0000-4000-8000-0000000000a1', 'team_admin@example.test', '{"full_name":"Ada Admin"}'),
  ('abcdabcd-0000-4000-8000-0000000000a2', 'team_approver@example.test', '{"full_name":"Pat Approver"}'),
  ('abcdabcd-0000-4000-8000-0000000000a3', 'team_viewer@example.test', '{}'),
  ('abcdabcd-0000-4000-8000-0000000000c1', 'team_holder@example.test', '{"full_name":"Hal Holder"}'),
  ('abcdabcd-0000-4000-8000-0000000000b1', 'other_admin@example.test', '{"full_name":"Olive Other"}');
-- Their profiles are created from the name given at account creation (member_profile_on_signup).
insert into public.tenants (id, name, slug) values
  ('abcdabcd-0000-4000-8000-000000000001', 'Team A', 'team-a'),
  ('abcdabcd-0000-4000-8000-000000000002', 'Team B', 'team-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('abcdabcd-0000-4000-8000-0000000000a1', 'abcdabcd-0000-4000-8000-000000000001', 'admin'),
  ('abcdabcd-0000-4000-8000-0000000000a2', 'abcdabcd-0000-4000-8000-000000000001', 'approver'),
  ('abcdabcd-0000-4000-8000-0000000000a3', 'abcdabcd-0000-4000-8000-000000000001', 'viewer'),
  ('abcdabcd-0000-4000-8000-0000000000c1', 'abcdabcd-0000-4000-8000-000000000001', 'budget_holder'),
  ('abcdabcd-0000-4000-8000-0000000000b1', 'abcdabcd-0000-4000-8000-000000000002', 'admin');
insert into public.invoices (id, tenant_id, source, status, assigned_approver_id) values
  ('abcdabcd-0000-4000-8000-0000000000f1', 'abcdabcd-0000-4000-8000-000000000001', 'upload', 'ready', 'abcdabcd-0000-4000-8000-0000000000a2');

-- ================================================================== names
select is(public.member_name('abcdabcd-0000-4000-8000-0000000000a2'), 'Pat Approver', 'a name comes from the admin-set profile');
select is(public.member_name('abcdabcd-0000-4000-8000-0000000000a3'), 'team_viewer', 'without one, the email''s local part');
-- The person edits their own user data (as Supabase lets them): the name shown does not change.
update auth.users set raw_user_meta_data = '{"full_name":"Ada Admin"}' where id = 'abcdabcd-0000-4000-8000-0000000000a2';
select is(public.member_name('abcdabcd-0000-4000-8000-0000000000a2'), 'Pat Approver', 'renaming yourself in your own user data -> the name shown is unchanged');
select ok(not has_table_privilege('authenticated', 'public.member_profiles', 'select') and not has_table_privilege('authenticated', 'public.member_profiles', 'update'), 'signed-in users cannot read or change profiles directly');

set local role authenticated;
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a2');
select is(public.current_member_name(), 'Pat Approver', 'the top bar shows the admin-set name');
select throws_ok($$select public.set_member_name('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a2', 'Ada Admin')$$, '42501', null, 'approver: rename themselves -> REFUSED');
select throws_ok($$select * from public.tenant_members_admin('abcdabcd-0000-4000-8000-000000000001')$$, '42501', null, 'approver: see the team list -> REFUSED');
select throws_ok($$select public.authorize_staff_invite('abcdabcd-0000-4000-8000-000000000001', 'new@example.test', 'New Person', 'approver')$$, '42501', null, 'approver: invite -> REFUSED');

-- ================================================================== the admin
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a1');
select is((select count(*) from public.tenant_members_admin('abcdabcd-0000-4000-8000-000000000001')), 3::bigint, 'admin: sees the three staff members (not the budget holder)');
select lives_ok($$select public.set_member_name('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a3', 'Vic Viewer')$$, 'admin: names a member');
select is((select full_name from public.tenant_members_admin('abcdabcd-0000-4000-8000-000000000001') where user_id = 'abcdabcd-0000-4000-8000-0000000000a3'), 'Vic Viewer', '... and the name is used everywhere');
select throws_ok($$select public.set_member_name('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000b1', 'Mallory')$$, '22023', null, 'admin: rename someone in ANOTHER organisation -> REFUSED');
select lives_ok($$select public.authorize_staff_invite('abcdabcd-0000-4000-8000-000000000001', 'New@Example.test', 'New Person', 'approver')$$, 'admin: authorises an invitation');
select throws_ok($$select public.authorize_staff_invite('abcdabcd-0000-4000-8000-000000000001', 'team_approver@example.test', 'Pat', 'viewer')$$, '42501', null, 'admin: invite an existing member -> REFUSED');
select throws_ok($$select public.authorize_staff_invite('abcdabcd-0000-4000-8000-000000000001', 'x@example.test', 'X', 'budget_holder')$$, '22023', null, 'admin: invite a budget holder here -> REFUSED (Budget holders has its own invitation)');
select throws_ok($$select public.set_member_role('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a1', 'approver')$$, '42501', null, 'admin: change their own role -> REFUSED');
select throws_ok($$select public.remove_member('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a1')$$, '42501', null, 'admin: remove themselves -> REFUSED');
select throws_ok($$select public.remove_member('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000c1')$$, '22023', null, 'admin: remove a budget holder here -> REFUSED (they have their own removal)');
select lives_ok($$select public.set_member_role('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a2', 'viewer')$$, 'admin: makes the approver a viewer');
reset role;
select is((select assigned_approver_id from public.invoices where id = 'abcdabcd-0000-4000-8000-0000000000f1'), null, '... and their assigned invoice goes back to the pool');
set local role authenticated;
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a1');
select lives_ok($$select public.set_member_role('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a2', 'admin')$$, 'admin: makes them an admin');

-- ================================================================== never zero admins
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a2');
select lives_ok($$select public.remove_member('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a1')$$, 'the second admin: removes the first (two admins, so allowed)');
reset role;
select is((select count(*) from public.memberships where tenant_id = 'abcdabcd-0000-4000-8000-000000000001' and role = 'admin'), 1::bigint, 'one admin left');
insert into public.memberships (user_id, tenant_id, role) values ('abcdabcd-0000-4000-8000-0000000000a1', 'abcdabcd-0000-4000-8000-000000000001', 'viewer');
set local role authenticated;
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a2');
select throws_ok($$select public.set_member_role('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a2', 'viewer')$$, '42501', null, 'the last admin: demote themselves -> REFUSED');
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a2', 'aal1');
select throws_ok($$select public.set_member_role('abcdabcd-0000-4000-8000-000000000001', 'abcdabcd-0000-4000-8000-0000000000a1', 'admin')$$, '42501', null, 'an admin without two-step verification: change a role -> REFUSED');

-- ================================================================== audited
reset role;
select ok((select count(*) from public.invoice_events where tenant_id = 'abcdabcd-0000-4000-8000-000000000001' and event_type like 'tenant.member_%') >= 5, 'every team change is in the audit trail');
select is((select detail->>'summary' from public.invoice_events where tenant_id = 'abcdabcd-0000-4000-8000-000000000001' and event_type = 'tenant.member_renamed'), 'team_viewer is now shown as Vic Viewer', 'a rename says what changed');
set local role authenticated;
select tests.as_user('abcdabcd-0000-4000-8000-0000000000a2');
select throws_ok($$select public.log_event('abcdabcd-0000-4000-8000-000000000001', null, 'tenant.member_role_changed', '{"summary":"forged"}')$$, '42501', null, 'forge a team change in the audit trail -> REFUSED');

select * from finish();
rollback;
