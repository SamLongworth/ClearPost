-- Migration 0047: module entitlements. The rule (has_module, module_tenants, require_module), the absence of any
-- "or the server" branch for signed-in people, who may execute what, the operator function and its audit trail,
-- what stopping accounts payable does to approved invoices and jobs, and holding jobs in claim_jobs.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated, anon;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2', p_role text default 'authenticated') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', p_role, 'aal', p_aal)::text, true);
$$;
grant execute on function tests.as_user(uuid, text, text) to authenticated, anon;

-- A: accounts payable. B: none. C: accounts payable, but a_admin is not a member. D: starts in the future. E: ended
-- by date. Users: a_admin (admin of A), b_admin (admin of B), d_admin, e_admin.
insert into auth.users (id, email) values
  ('31000000-0000-4000-8000-0000000000a1', 'me_a_admin@example.test'),
  ('31000000-0000-4000-8000-0000000000b1', 'me_b_admin@example.test'),
  ('31000000-0000-4000-8000-0000000000d1', 'me_d_admin@example.test'),
  ('31000000-0000-4000-8000-0000000000e1', 'me_e_admin@example.test');
insert into public.tenants (id, name, slug) values
  ('31000000-0000-4000-8000-000000000001', 'Module A', 'module-a'),
  ('31000000-0000-4000-8000-000000000002', 'Module B', 'module-b'),
  ('31000000-0000-4000-8000-000000000003', 'Module C', 'module-c'),
  ('31000000-0000-4000-8000-000000000004', 'Module D', 'module-d'),
  ('31000000-0000-4000-8000-000000000005', 'Module E', 'module-e');
insert into public.memberships (user_id, tenant_id, role) values
  ('31000000-0000-4000-8000-0000000000a1', '31000000-0000-4000-8000-000000000001', 'admin'),
  ('31000000-0000-4000-8000-0000000000b1', '31000000-0000-4000-8000-000000000002', 'admin'),
  ('31000000-0000-4000-8000-0000000000d1', '31000000-0000-4000-8000-000000000004', 'admin'),
  ('31000000-0000-4000-8000-0000000000e1', '31000000-0000-4000-8000-000000000005', 'admin');

-- ================================================================== the operator grants (and the trail records it)
select is(public.operator_set_entitlement('module-a', 'ap', 'active', null, null, 'Sam', 'Pilot client')->>'to', 'active', 'operator: grants accounts payable to A');
select lives_ok($$select public.operator_set_entitlement('module-c', 'ap', 'active', null, null, 'Sam', 'Another client')$$, 'operator: grants C');
select lives_ok($$select public.operator_set_entitlement('module-d', 'ap', 'active', ((now() at time zone 'Europe/London')::date + 5), null, 'Sam', 'Starts next week')$$, 'operator: grants D from a future date');
select lives_ok($$select public.operator_set_entitlement('module-e', 'ap', 'active', null, ((now() at time zone 'Europe/London')::date + 30), 'Sam', 'Thirty-day trial')$$, 'operator: grants E until a date');
select results_eq(
  $$select event_type, actor_type::text, detail->>'summary', detail->>'operator', detail->>'reason', detail->>'from', detail->>'to'
      from public.invoice_events where tenant_id = '31000000-0000-4000-8000-000000000001'$$,
  $$values ('module.entitlement_changed', 'system', 'Accounts payable switched on by Clearpost.', 'Sam', 'Pilot client', null::text, 'active')$$,
  'the grant is in the trail: what, who, why, before and after');
select ok((select created_at from public.invoice_events where tenant_id = '31000000-0000-4000-8000-000000000001') is not null, '... and when');
select is((select changed_by from public.module_entitlements where tenant_id = '31000000-0000-4000-8000-000000000001'), 'Sam', 'the row records who changed it last');

select throws_ok($$select public.operator_set_entitlement('module-a', 'ap', 'active', null, null, ' ', 'x')$$, '22023', null, 'no operator name -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('module-a', 'ap', 'active', null, null, 'Sam', '')$$, '22023', null, 'no reason -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('module-a', 'ap', 'requested', null, null, 'Sam', 'x')$$, '22023', null, 'status requested -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('module-a', 'ap', 'active', '2027-02-01', '2027-01-01', 'Sam', 'x')$$, '22023', null, 'end before start -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('nobody', 'ap', 'active', null, null, 'Sam', 'x')$$, 'P0002', null, 'unknown organisation -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('module-a', 'payroll', 'active', null, null, 'Sam', 'x')$$, 'P0002', null, 'unknown module -> REFUSED');
select throws_ok($$insert into public.module_entitlements (tenant_id, module_key) values ('31000000-0000-4000-8000-000000000002', 'payroll')$$, '23503', null, 'a key not in the catalogue -> REFUSED by the database');

-- A change by hand in the SQL editor is still recorded, as an unknown operator.
update public.module_entitlements set reason = 'Edited by hand' where tenant_id = '31000000-0000-4000-8000-000000000003';
select is((select detail->>'operator' from public.invoice_events where tenant_id = '31000000-0000-4000-8000-000000000003' order by id desc limit 1),
  'unknown (direct database change)', 'a direct database change is audited, operator unknown');
select throws_ok($$delete from public.module_entitlements where tenant_id = '31000000-0000-4000-8000-000000000003'$$, '42501', null, 'deleting an entitlement -> REFUSED (set it to ended)');
select throws_ok($$update public.invoice_events set detail = '{}' where tenant_id = '31000000-0000-4000-8000-000000000001'$$, null, null, 'the trail stays append-only');

-- ================================================================== the rule, for signed-in people
set local role authenticated;
select tests.as_user('31000000-0000-4000-8000-0000000000a1');
select ok(public.has_module('31000000-0000-4000-8000-000000000001', 'ap'), 'A admin: A has accounts payable');
select ok(not public.has_module('31000000-0000-4000-8000-000000000003', 'ap'), 'A admin: C (has it, not my organisation) -> false: never revealed');
select ok(not public.has_module('31000000-0000-4000-8000-000000000002', 'ap'), 'A admin: B -> false');
select set_eq($$select public.module_tenants('ap')$$, array['31000000-0000-4000-8000-000000000001'::uuid], 'A admin: module_tenants lists only A');
select is((select count(*) from public.module_entitlements), 1::bigint, 'A admin reads only A''s entitlements (not C, D or E)');
select throws_ok($$insert into public.module_entitlements (tenant_id, module_key) values ('31000000-0000-4000-8000-000000000001', 'ap') on conflict do nothing$$, '42501', null, 'A admin (two-step verified): add an entitlement -> REFUSED');
select throws_ok($$update public.module_entitlements set status = 'active' where tenant_id = '31000000-0000-4000-8000-000000000001'$$, '42501', null, 'A admin: change an entitlement -> REFUSED');
select throws_ok($$delete from public.module_entitlements where tenant_id = '31000000-0000-4000-8000-000000000001'$$, '42501', null, 'A admin: delete an entitlement -> REFUSED');
select throws_ok($$select public.operator_set_entitlement('module-b', 'ap', 'active', null, null, 'me', 'x')$$, '42501', null, 'A admin: the operator function -> REFUSED (cannot execute)');
select tests.as_user('31000000-0000-4000-8000-0000000000b1');
select ok(not public.has_module('31000000-0000-4000-8000-000000000002', 'ap'), 'B admin: B has no accounts payable');
select is((select count(*) from public.module_entitlements), 0::bigint, 'B admin reads no entitlements (none of its own, nobody else''s)');
select tests.as_user('31000000-0000-4000-8000-0000000000d1');
select ok(not public.has_module('31000000-0000-4000-8000-000000000004', 'ap'), 'D: a start date in the future -> not yet');
select tests.as_user('31000000-0000-4000-8000-0000000000e1');
select ok(public.has_module('31000000-0000-4000-8000-000000000005', 'ap'), 'E: before its end date -> yes');
reset role;

-- ================================================================== no "or the server" branch for signed-in people
-- has_module and module_tenants have no server branch at all, and the server's own check (tenant_has_module) and
-- require_module cannot be executed by anyone signed in, whatever their claims say.
set local role authenticated;
select tests.as_user('31000000-0000-4000-8000-0000000000a1', 'aal2', 'service_role');
select ok(not public.has_module('31000000-0000-4000-8000-000000000003', 'ap'), 'A admin claiming role service_role: has_module(C) still false');
select set_eq($$select public.module_tenants('ap')$$, array['31000000-0000-4000-8000-000000000001'::uuid], '... module_tenants still only A');
select throws_ok($$select public.tenant_has_module('31000000-0000-4000-8000-000000000003', 'ap')$$, '42501', null, '... tenant_has_module -> REFUSED (cannot execute)');
select throws_ok($$select public.require_module('31000000-0000-4000-8000-000000000003', 'ap')$$, '42501', null, '... require_module -> REFUSED (cannot execute)');
select set_config('request.jwt.claims', '{"role":"service_role","aal":"aal2"}', true);
select ok(not public.has_module('31000000-0000-4000-8000-000000000003', 'ap'), 'signed in with no user id and role service_role claimed: has_module(C) false');
select is((select count(*) from public.module_tenants('ap')), 0::bigint, '... module_tenants empty');
reset role;
set local role anon;
select throws_ok($$select public.has_module('31000000-0000-4000-8000-000000000001', 'ap')$$, '42501', null, 'signed out: has_module -> REFUSED (cannot execute)');
reset role;
-- A signed-in person reaching require_module through a database function (as its owner) is still held to their own
-- membership: there is no server branch inside it either.
select tests.as_user('31000000-0000-4000-8000-0000000000a1', 'aal2', 'service_role');
select throws_ok($$select public.require_module('31000000-0000-4000-8000-000000000003', 'ap')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'require_module for an organisation they are not in -> REFUSED even as the owner');
select lives_ok($$select public.require_module('31000000-0000-4000-8000-000000000001', 'ap')$$, 'require_module for their own organisation with the module -> passes');
select set_config('request.jwt.claims', '', true);

-- ================================================================== who may execute what
-- None of these may be executed by PUBLIC, anon or authenticated. A null ACL means PUBLIC may execute, so it fails too.
select is(
  (select string_agg(p.oid::regprocedure::text, ', ' order by 1) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname in ('operator_set_entitlement', 'end_expired_entitlements', 'apply_module_stop', 'tenant_has_module', 'require_module',
                         'require_module_for', 'entitlement_live', 'job_module', 'claim_jobs', 'module_entitlements_stamp',
                         'module_entitlements_audit', 'module_entitlements_no_delete', 'operator_purge_tenant', 'set_live_posting')
           or p.proname like '%\_\_ap' escape '\')
      and (p.proacl is null
           or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
           or has_function_privilege('anon', p.oid, 'execute')
           or has_function_privilege('authenticated', p.oid, 'execute'))),
  null, 'operator, server-only and helper functions: EXECUTE revoked from PUBLIC, anon and authenticated');
select cmp_ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like '%\_\_ap' escape '\'),
  '>=', 26::bigint, '... including every original accounts payable function kept under <name>__ap');
select ok(has_function_privilege('service_role', 'public.operator_set_entitlement(text, text, public.entitlement_status, date, date, text, text)', 'execute'), 'the server may run the operator function');

-- ================================================================== stopping accounts payable (A)
insert into public.invoices (id, tenant_id, source, status, approver_id, approved_at, post_requested_at) values
  ('31000000-0000-4000-8000-0000000000f1', '31000000-0000-4000-8000-000000000001', 'upload', 'approved', '31000000-0000-4000-8000-0000000000a1', now(), null),
  ('31000000-0000-4000-8000-0000000000f2', '31000000-0000-4000-8000-000000000001', 'upload', 'approved', '31000000-0000-4000-8000-0000000000a1', now(), null),
  ('31000000-0000-4000-8000-0000000000f3', '31000000-0000-4000-8000-000000000001', 'upload', 'ready', null, null, null);
-- Requesting the posting queues it (trigger queue_posting), as approval does.
update public.invoices set post_requested_at = now() where id in ('31000000-0000-4000-8000-0000000000f1', '31000000-0000-4000-8000-0000000000f2');
-- f1: its posting is queued. f2: its posting is already under way with Xero (a draft created).
update public.xero_postings set state = 'created' where invoice_id = '31000000-0000-4000-8000-0000000000f2';
insert into public.jobs (tenant_id, type, payload, idempotency_key) values
  ('31000000-0000-4000-8000-000000000001', 'invoice.extract', '{"invoiceId":"31000000-0000-4000-8000-0000000000f3"}', 't310-extract'),
  ('31000000-0000-4000-8000-000000000001', 'notify.send', '{"kind":"invoice_assigned"}', 't310-notify'),
  ('31000000-0000-4000-8000-000000000001', 'email.deliver', '{"emailId":"x"}', 't310-deliver');
select is((select count(*) from public.jobs where tenant_id = '31000000-0000-4000-8000-000000000001' and type = 'invoice.post' and status = 'queued'), 2::bigint, 'set-up: two postings queued by approval');

select is(public.operator_set_entitlement('module-a', 'ap', 'suspended', null, null, 'Sam', 'Unpaid invoice')->>'approvals_cleared', '1',
  'suspending A clears the approval of the one invoice not yet sent to Xero');
select results_eq($$select status::text, approver_id, approved_at, post_requested_at from public.invoices where id = '31000000-0000-4000-8000-0000000000f1'$$,
  $$values ('needs_review', null::uuid, null::timestamptz, null::timestamptz)$$, '... it goes back to review with no approval');
select is((select state from public.xero_postings where invoice_id = '31000000-0000-4000-8000-0000000000f1'), 'failed', '... its posting is marked not sent');
select is((select status::text from public.jobs where idempotency_key like 'invoice.post:31000000-0000-4000-8000-0000000000f1%'), 'dead', '... its posting job is cancelled');
select is((select status::text from public.invoices where id = '31000000-0000-4000-8000-0000000000f2'), 'approved', 'a posting already under way with Xero is left as it is');
select is((select status::text from public.jobs where idempotency_key like 'invoice.post:31000000-0000-4000-8000-0000000000f2%'), 'queued', '... its job is held, not cancelled (finishes when the module returns: no duplicate bill)');
select is((select status::text from public.jobs where idempotency_key = 't310-notify'), 'dead', 'queued AP emails are dropped as out of date');
select is((select status::text from public.jobs where idempotency_key = 't310-extract'), 'queued', 'reading and checks are held, not cancelled');
select is((select count(*) from public.invoice_events where invoice_id = '31000000-0000-4000-8000-0000000000f1' and event_type = 'invoice.approval_cleared'), 1::bigint, 'the cleared approval is in the trail');
select is((select count(*) from public.invoices where tenant_id = '31000000-0000-4000-8000-000000000001'), 3::bigint, 'nothing is deleted');

-- Held jobs: the worker claims only organisation-level work for A while it is suspended.
update public.jobs set run_after = now() - interval '1 minute' where tenant_id <> '31000000-0000-4000-8000-000000000001' and status = 'queued';
update public.jobs set status = 'succeeded' where tenant_id <> '31000000-0000-4000-8000-000000000001' and status in ('queued', 'running');
select set_eq($$select type from public.claim_jobs('t310', 50)$$, array['email.deliver'], 'claim_jobs while A is suspended: only email delivery (organisation-level) is claimed');
select lives_ok($$select public.operator_set_entitlement('module-a', 'ap', 'active', null, null, 'Sam', 'Paid')$$, 'reactivating A');
select set_eq($$select type from public.claim_jobs('t310', 50)$$, array['invoice.extract', 'invoice.post'], 'after reactivation the held jobs run as they were (the extract, the posting under way)');
select is((select status::text from public.invoices where id = '31000000-0000-4000-8000-0000000000f1'), 'needs_review', 'the cleared invoice still needs a new review and approval');

-- ================================================================== the end date
update public.module_entitlements set ends_on = (now() at time zone 'Europe/London')::date - 1 where tenant_id = '31000000-0000-4000-8000-000000000005';
select is(public.end_expired_entitlements(), 1, 'the daily check ends one entitlement whose end date passed');
select results_eq($$select status::text, changed_by from public.module_entitlements where tenant_id = '31000000-0000-4000-8000-000000000005'$$,
  $$values ('ended', 'Clearpost (end date reached)')$$, '... recorded as ended by the end date');
select is((select detail->>'to' from public.invoice_events where tenant_id = '31000000-0000-4000-8000-000000000005' order by id desc limit 1), 'ended', '... and in the trail');
select is(public.end_expired_entitlements(), 0, 'running it again ends nothing');

select * from finish();
rollback;
