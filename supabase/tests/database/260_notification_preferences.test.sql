-- Migration 0041 (stage D): each staff member reads and writes only their own notification settings, with
-- two-step verification; the outbox stays server only. Each test name says who does what, and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('abababab-0000-4000-8000-0000000000a1', 'pref_admin@example.test'),
  ('abababab-0000-4000-8000-0000000000a2', 'pref_approver@example.test'),
  ('abababab-0000-4000-8000-0000000000c1', 'pref_holder@example.test'),
  ('abababab-0000-4000-8000-0000000000b1', 'pref_other@example.test');
insert into public.tenants (id, name, slug) values
  ('abababab-0000-4000-8000-000000000001', 'Prefs A', 'prefs-a'),
  ('abababab-0000-4000-8000-000000000002', 'Prefs B', 'prefs-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('abababab-0000-4000-8000-0000000000a1', 'abababab-0000-4000-8000-000000000001', 'admin'),
  ('abababab-0000-4000-8000-0000000000a2', 'abababab-0000-4000-8000-000000000001', 'approver'),
  ('abababab-0000-4000-8000-0000000000c1', 'abababab-0000-4000-8000-000000000001', 'budget_holder'),
  ('abababab-0000-4000-8000-0000000000b1', 'abababab-0000-4000-8000-000000000002', 'admin');
insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values
  ('abababab-0000-4000-8000-0000000000a2', 'abababab-0000-4000-8000-000000000001', 'approval_digest', false);

select ok((select relrowsecurity from pg_class where oid = 'public.notification_preferences'::regclass), 'notification_preferences has row level security');
select throws_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000a1', 'abababab-0000-4000-8000-000000000001', 'marketing', true)$$,
  '23514', null, 'an unknown kind -> REFUSED');
select throws_ok($$insert into public.email_outbox (tenant_id, template, to_address, subject, body_text) values ('abababab-0000-4000-8000-000000000001', 'newsletter', 'a@b.c', 's', 'b')$$,
  '23514', null, 'an outbox email with an unknown template -> REFUSED (fixed templates only)');

set local role authenticated;
select tests.as_user('abababab-0000-4000-8000-0000000000a1');
select lives_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000a1', 'abababab-0000-4000-8000-000000000001', 'posting_failed', false)$$,
  'admin: turns off their own email');
select lives_ok($$update public.notification_preferences set enabled = true where user_id = 'abababab-0000-4000-8000-0000000000a1' and kind = 'posting_failed'$$,
  'admin: turns it back on');
select is((select count(*) from public.notification_preferences), 1::bigint, 'admin: sees only their own setting, not the approver''s');
select throws_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000a2', 'abababab-0000-4000-8000-000000000001', 'posting_failed', false)$$,
  '42501', null, 'admin: turn off the APPROVER''s email -> REFUSED');
select lives_ok($$update public.notification_preferences set enabled = true where user_id = 'abababab-0000-4000-8000-0000000000a2'$$,
  'admin: try to turn the approver''s digest back on (row-level security hides the row)');
reset role;
select is((select enabled from public.notification_preferences where user_id = 'abababab-0000-4000-8000-0000000000a2' and kind = 'approval_digest'), false,
  '... and the approver''s setting is unchanged');
set local role authenticated;
select tests.as_user('abababab-0000-4000-8000-0000000000a1');
select throws_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000a1', 'abababab-0000-4000-8000-000000000002', 'posting_failed', false)$$,
  '42501', null, 'admin: a setting in ANOTHER organisation -> REFUSED');
select throws_ok($$select count(*) from public.email_outbox$$, '42501', null, 'admin: read the outbox -> REFUSED (server only)');

select tests.as_user('abababab-0000-4000-8000-0000000000a1', 'aal1');
select is((select count(*) from public.notification_preferences), 0::bigint, 'admin without two-step verification: sees nothing');
select throws_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000a1', 'abababab-0000-4000-8000-000000000001', 'approval_digest', false)$$,
  '42501', null, 'admin without two-step verification: change a setting -> REFUSED');

select tests.as_user('abababab-0000-4000-8000-0000000000a2');
select results_eq($$select kind, enabled from public.notification_preferences$$, $$values ('approval_digest', false)$$, 'approver: sees their own setting');

select tests.as_user('abababab-0000-4000-8000-0000000000c1');
select throws_ok($$insert into public.notification_preferences (user_id, tenant_id, kind, enabled) values ('abababab-0000-4000-8000-0000000000c1', 'abababab-0000-4000-8000-000000000001', 'approval_digest', false)$$,
  '42501', null, 'budget holder: staff settings -> REFUSED (their approval emails are not optional)');

select tests.as_user('abababab-0000-4000-8000-0000000000b1');
select is((select count(*) from public.notification_preferences), 0::bigint, 'another organisation''s admin: sees nothing');

select * from finish();
rollback;
