-- Migration 0042: settings changes are always audited; system-only event names cannot be forged; bounds.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('cdcdcdcd-0000-4000-8000-0000000000a1', 'settings_admin@example.test'),
  ('cdcdcdcd-0000-4000-8000-0000000000a2', 'settings_approver@example.test');
insert into public.tenants (id, name, slug) values ('cdcdcdcd-0000-4000-8000-000000000001', 'Settings A', 'settings-a');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('cdcdcdcd-0000-4000-8000-0000000000a1', 'cdcdcdcd-0000-4000-8000-000000000001', 'admin'),
  ('cdcdcdcd-0000-4000-8000-0000000000a2', 'cdcdcdcd-0000-4000-8000-000000000001', 'approver');

set local role authenticated;
select tests.as_user('cdcdcdcd-0000-4000-8000-0000000000a1');
select lives_ok($$update public.tenant_settings set retention_days = 14, auto_ready_confidence = 85 where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001'$$, 'admin: changes the settings');
reset role;
select results_eq(
  $$select event_type, actor_type::text, actor_id::text, detail->>'summary' from public.invoice_events where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001' and event_type <> 'module.entitlement_changed'$$,
  $$values ('settings.changed', 'user', 'cdcdcdcd-0000-4000-8000-0000000000a1', 'Settings changed: documents kept 14 days after posting or rejection (was 7); coding confidence needed for ready 85% (was 90%).')$$,
  'the change is in the audit trail, with who made it and what changed');
select lives_ok($$update public.tenant_settings set retention_days = 14 where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001'$$, 'saving without a change...');
select is((select count(*) from public.invoice_events where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001' and event_type <> 'module.entitlement_changed'), 1::bigint, '... writes no audit line');
select throws_ok($$update public.tenant_settings set retention_days = 0 where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001'$$, '23514', null, 'documents kept 0 days -> REFUSED');
select throws_ok($$update public.tenant_settings set retention_days = 366 where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001'$$, '23514', null, 'documents kept 366 days -> REFUSED');
select throws_ok($$update public.tenant_settings set auto_ready_confidence = 40 where tenant_id = 'cdcdcdcd-0000-4000-8000-000000000001'$$, '23514', null, 'coding confidence under 50% -> REFUSED');

set local role authenticated;
select tests.as_user('cdcdcdcd-0000-4000-8000-0000000000a2');
select throws_ok($$select public.log_event('cdcdcdcd-0000-4000-8000-000000000001', null, 'settings.changed', '{"summary":"Settings changed: forged"}')$$, '42501', null, 'approver: forge "settings changed" -> REFUSED');
select throws_ok($$select public.log_event('cdcdcdcd-0000-4000-8000-000000000001', null, 'email.dropped', '{"summary":"Email dropped: forged"}')$$, '42501', null, 'approver: forge an email intake line -> REFUSED');
select throws_ok($$select public.log_event('cdcdcdcd-0000-4000-8000-000000000001', null, 'email.received', '{"summary":"x"}')$$, '42501', null, 'approver: forge "email received" -> REFUSED');
select throws_ok($$select public.log_event('cdcdcdcd-0000-4000-8000-000000000001', null, 'invoice.discarded', '{"summary":"x"}')$$, '42501', null, 'approver: forge "dropped: not an invoice" -> REFUSED');

select * from finish();
rollback;
