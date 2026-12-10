-- Migration 0048: an organisation without accounts payable (never had it, suspended, or ended) cannot read or
-- write accounts payable data or call accounts payable functions, in any role; another organisation's data never
-- shows; organisation-level audit entries stay visible; and every table holding organisation data is classified,
-- with the module rule on every accounts payable table people can reach (a new table that forgets fails here).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
grant execute on function tests.as_user(uuid) to authenticated;

-- The accounts payable tables people can reach, and the server-only ones (no grants, no policies).
create function tests.ap_tables() returns text[] language sql immutable as $$
  select array['invoices', 'invoice_lines', 'invoice_notes', 'invoice_approvals', 'invoice_bank_details', 'approval_requests',
               'bank_verifications', 'xero_postings', 'ai_calls', 'inbound_messages', 'inbound_forwarding_codes', 'departments',
               'department_members', 'suppliers', 'supplier_bank_accounts', 'coding_rules', 'supplier_coding_history'];
$$;
create function tests.ap_server_only_tables() returns text[] language sql immutable as $$ select array['ai_spend_reservations', 'inbound_attachments']; $$;
create function tests.org_tables() returns text[] language sql immutable as $$
  select array['connections', 'connection_secrets', 'email_outbox', 'jobs', 'memberships', 'module_entitlements', 'nominal_accounts',
               'notification_preferences', 'ops_purge_log', 'tax_rates', 'tenant_settings', 'tracking_options', 'invoice_events'];
$$;
grant execute on function tests.ap_tables() to authenticated;

-- Every accounts payable row the caller can see, across all accounts payable tables (as the caller: invoker rights).
-- Tables whose columns the caller has no grant on count as 0 for this purpose (they cannot read them at all).
create function tests.ap_rows() returns bigint language plpgsql as $$
declare t text; n bigint; total bigint := 0;
begin
  foreach t in array tests.ap_tables() loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      total := total + n;
    exception when insufficient_privilege then null;
    end;
  end loop;
  return total;
end;
$$;
grant execute on function tests.ap_rows() to authenticated;
-- How many rows a change touched (as the caller).
create function tests.affected(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function tests.affected(text) to authenticated;

-- X: accounts payable. Y: never had it. Z: ended.
insert into auth.users (id, email) values
  ('32000000-0000-4000-8000-0000000000a1', 'mx_admin@example.test'),
  ('32000000-0000-4000-8000-0000000000b1', 'my_admin@example.test'),
  ('32000000-0000-4000-8000-0000000000b2', 'my_approver@example.test'),
  ('32000000-0000-4000-8000-0000000000b3', 'my_viewer@example.test'),
  ('32000000-0000-4000-8000-0000000000b4', 'my_budget@example.test'),
  ('32000000-0000-4000-8000-0000000000c1', 'mz_admin@example.test');
insert into public.tenants (id, name, slug) values
  ('32000000-0000-4000-8000-000000000001', 'Enforce X', 'enforce-x'),
  ('32000000-0000-4000-8000-000000000002', 'Enforce Y', 'enforce-y'),
  ('32000000-0000-4000-8000-000000000003', 'Enforce Z', 'enforce-z');
insert into public.memberships (user_id, tenant_id, role) values
  ('32000000-0000-4000-8000-0000000000a1', '32000000-0000-4000-8000-000000000001', 'admin'),
  ('32000000-0000-4000-8000-0000000000b1', '32000000-0000-4000-8000-000000000002', 'admin'),
  ('32000000-0000-4000-8000-0000000000b2', '32000000-0000-4000-8000-000000000002', 'approver'),
  ('32000000-0000-4000-8000-0000000000b3', '32000000-0000-4000-8000-000000000002', 'viewer'),
  ('32000000-0000-4000-8000-0000000000b4', '32000000-0000-4000-8000-000000000002', 'budget_holder'),
  ('32000000-0000-4000-8000-0000000000c1', '32000000-0000-4000-8000-000000000003', 'admin');
select public.operator_set_entitlement('enforce-x', 'ap', 'active', null, null, 'test', 'X has it');
select public.operator_set_entitlement('enforce-z', 'ap', 'ended', null, null, 'test', 'Z ended');

-- The same accounts payable data in X, Y and Z (created by the server, as intake would).
do $$
declare t uuid; k text; u uuid;
begin
  foreach t in array array['32000000-0000-4000-8000-000000000001', '32000000-0000-4000-8000-000000000002', '32000000-0000-4000-8000-000000000003']::uuid[] loop
    k := substr(t::text, 36, 1);
    u := case k when '1' then '32000000-0000-4000-8000-0000000000a1' when '2' then '32000000-0000-4000-8000-0000000000b1' else '32000000-0000-4000-8000-0000000000c1' end::uuid;
    insert into public.suppliers (id, tenant_id, xero_contact_id, name) values (('32000000-0000-4000-8000-00000000050' || k)::uuid, t, 'x-' || k, 'Supplier ' || k);
    insert into public.invoices (id, tenant_id, source, status, supplier_id) values (('32000000-0000-4000-8000-00000000010' || k)::uuid, t, 'upload', 'ready', ('32000000-0000-4000-8000-00000000050' || k)::uuid);
    insert into public.invoice_lines (tenant_id, invoice_id, line_no, net) values (t, ('32000000-0000-4000-8000-00000000010' || k)::uuid, 1, 10);
    insert into public.coding_rules (tenant_id, supplier_id, nominal, source) values (t, ('32000000-0000-4000-8000-00000000050' || k)::uuid, '5000', 'manual');
    insert into public.departments (id, tenant_id, name) values (('32000000-0000-4000-8000-00000000060' || k)::uuid, t, 'Marketing');
    insert into public.inbound_messages (tenant_id, provider_message_id, status) values (t, 'pm-' || k, 'processed');
    insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail)
      values (t, ('32000000-0000-4000-8000-00000000010' || k)::uuid, 'system', null, 'invoice.received', '{"summary":"Received"}'),
             (t, null, 'user', u, 'settings.changed', '{"summary":"Settings changed"}');
  end loop;
end;
$$;
insert into public.department_members (department_id, tenant_id, user_id) values
  ('32000000-0000-4000-8000-000000000602', '32000000-0000-4000-8000-000000000002', '32000000-0000-4000-8000-0000000000b4');
-- A department request on Y's invoice, made while Y still had the module (granted and then ended below for Y? no:
-- Y never had it; the request is created by the server so the budget holder has something to try to open).
insert into public.approval_requests (id, tenant_id, invoice_id, requested_by, assignee, department_id)
  values ('32000000-0000-4000-8000-000000000702', '32000000-0000-4000-8000-000000000002', '32000000-0000-4000-8000-000000000102',
          '32000000-0000-4000-8000-0000000000b1', '32000000-0000-4000-8000-0000000000b4', '32000000-0000-4000-8000-000000000602');

-- ================================================================== the control: X sees its own data
set local role authenticated;
select tests.as_user('32000000-0000-4000-8000-0000000000a1');
select cmp_ok(tests.ap_rows(), '>=', 6::bigint, 'X admin (has the module) sees X''s accounts payable data');
select is((select count(*) from public.invoices where tenant_id <> '32000000-0000-4000-8000-000000000001'), 0::bigint, 'X admin sees no other organisation''s invoices');
select throws_ok($$select public.approve_invoice('32000000-0000-4000-8000-000000000102')$$, '42501', 'Invoice not found.',
  'X admin calling on Y''s invoice: the usual "not found" (nothing reveals Y''s invoice or its modules)');

-- ================================================================== Y never had it: every role sees and writes nothing
select tests.as_user('32000000-0000-4000-8000-0000000000b1');
select is(tests.ap_rows(), 0::bigint, 'Y admin: no accounts payable rows in any table');
select tests.as_user('32000000-0000-4000-8000-0000000000b2');
select is(tests.ap_rows(), 0::bigint, 'Y approver: none');
select tests.as_user('32000000-0000-4000-8000-0000000000b3');
select is(tests.ap_rows(), 0::bigint, 'Y viewer: none');
select tests.as_user('32000000-0000-4000-8000-0000000000b4');
select is(tests.ap_rows(), 0::bigint, 'Y budget holder: none');
select is((select count(*) from public.portal_requests()), 0::bigint, 'Y budget holder: the portal lists no requests');
select throws_ok($$select public.portal_invoice('32000000-0000-4000-8000-000000000702')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'Y budget holder: open the request -> REFUSED');
select throws_ok($$select public.portal_document_path('32000000-0000-4000-8000-000000000702')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'Y budget holder: its document -> REFUSED');
select throws_ok($$select public.department_approve('32000000-0000-4000-8000-000000000702')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'Y budget holder: approve -> REFUSED');
select throws_ok($$select public.department_reject('32000000-0000-4000-8000-000000000702', 'no')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'Y budget holder: reject -> REFUSED');

select tests.as_user('32000000-0000-4000-8000-0000000000b1');
select throws_ok($$insert into public.invoices (tenant_id, source, status) values ('32000000-0000-4000-8000-000000000002', 'upload', 'received')$$, '42501', null, 'Y admin: add an invoice -> REFUSED');
select is(tests.affected($q$update public.invoices set nominal_suggested = '1' where tenant_id = '32000000-0000-4000-8000-000000000002'$q$), 0::bigint, 'Y admin: change an invoice -> nothing changes');
select is(tests.affected($q$update public.invoice_lines set nominal = '1' where tenant_id = '32000000-0000-4000-8000-000000000002'$q$), 0::bigint, 'Y admin: change a line -> nothing changes');
select throws_ok($$insert into public.coding_rules (tenant_id, nominal, source) values ('32000000-0000-4000-8000-000000000002', '5000', 'manual')$$, '42501', null, 'Y admin: add a coding rule -> REFUSED');
select throws_ok($q$update public.coding_rules set nominal = '1' where tenant_id = '32000000-0000-4000-8000-000000000002'$q$, '42501', null, 'Y admin: change a coding rule -> REFUSED');

-- Every accounts payable function a signed-in person can call.
select throws_ok(format($$select public.%s$$, c), '42501', 'Accounts payable is not switched on for this organisation.', 'Y admin: ' || c || ' -> REFUSED')
from unnest(array[
  'acknowledge_xero_bank_change(''32000000-0000-4000-8000-000000000102'')',
  'approve_invoice(''32000000-0000-4000-8000-000000000102'')',
  'assign_invoice(''32000000-0000-4000-8000-000000000102'', ''32000000-0000-4000-8000-0000000000b2'')',
  'authorize_budget_holder_invite(''32000000-0000-4000-8000-000000000002'', ''new@example.test'', ''New'', ''Marketing'')',
  'cancel_department_request(''32000000-0000-4000-8000-000000000702'', ''no'')',
  'hold_invoice(''32000000-0000-4000-8000-000000000102'', ''wait'')',
  'inbound_token_for_admin(''32000000-0000-4000-8000-000000000002'')',
  'log_event(''32000000-0000-4000-8000-000000000002'', ''32000000-0000-4000-8000-000000000102'', ''invoice.viewed'')',
  'posting_xero_message(''32000000-0000-4000-8000-000000000102'')',
  'reject_invoice(''32000000-0000-4000-8000-000000000102'', ''no'')',
  'release_hold(''32000000-0000-4000-8000-000000000102'')',
  'remove_budget_holder(''32000000-0000-4000-8000-000000000002'', ''32000000-0000-4000-8000-0000000000b4'')',
  'rename_department(''32000000-0000-4000-8000-000000000602'', ''Sales'')',
  'request_department_approval(''32000000-0000-4000-8000-000000000102'', ''32000000-0000-4000-8000-0000000000b4'', ''32000000-0000-4000-8000-000000000602'')',
  'retry_posting(''32000000-0000-4000-8000-000000000102'')',
  'rotate_inbound_token(''32000000-0000-4000-8000-000000000002'')',
  'send_back_to_review(''32000000-0000-4000-8000-000000000102'', ''look'')',
  'set_budget_holder_department(''32000000-0000-4000-8000-000000000002'', ''32000000-0000-4000-8000-0000000000b4'', ''Sales'')',
  'tenant_approvers(''32000000-0000-4000-8000-000000000002'')',
  'tenant_budget_holders(''32000000-0000-4000-8000-000000000002'')',
  'verify_bank_details(''32000000-0000-4000-8000-000000000102'', ''phone'', ''called'')',
  'why_cannot_approve(''32000000-0000-4000-8000-000000000102'')']) as c;
select cmp_ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like '%\_\_ap' escape '\'),
  '=', 27::bigint, 'every wrapped function is covered: 22 above, the 4 portal and department-decision ones, and portal_requests (filtered)');

-- The audit trail: organisation-level entries stay visible; entries about invoices are hidden.
select results_eq($$select event_type from public.invoice_events where tenant_id = '32000000-0000-4000-8000-000000000002' order by id$$,
  $$values ('settings.changed')$$, 'Y admin: sees organisation-level audit entries, not invoice entries');
select lives_ok($$select public.log_event('32000000-0000-4000-8000-000000000002', null, 'xero.disconnected', '{"summary":"x"}')$$, 'Y admin: organisation-level events can still be logged');

-- ================================================================== Z ended: same as never had it, and nothing deleted
select tests.as_user('32000000-0000-4000-8000-0000000000c1');
select is(tests.ap_rows(), 0::bigint, 'Z admin (ended): no accounts payable rows');
select throws_ok($$select public.approve_invoice('32000000-0000-4000-8000-000000000103')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'Z admin: approve -> REFUSED');
reset role;
select is((select count(*) from public.invoices where tenant_id = '32000000-0000-4000-8000-000000000003'), 1::bigint, 'Z''s data is still there (hidden, not deleted)');

-- ================================================================== suspending X hides it; reactivating shows it again
select public.operator_set_entitlement('enforce-x', 'ap', 'suspended', null, null, 'test', 'Suspended');
set local role authenticated;
select tests.as_user('32000000-0000-4000-8000-0000000000a1');
select is(tests.ap_rows(), 0::bigint, 'X suspended: X admin sees nothing');
reset role;
select public.operator_set_entitlement('enforce-x', 'ap', 'active', null, null, 'test', 'Back');
set local role authenticated;
select tests.as_user('32000000-0000-4000-8000-0000000000a1');
select cmp_ok(tests.ap_rows(), '>=', 6::bigint, 'X reactivated: the same data is back');
reset role;

-- ================================================================== evaluated once per query, not per row
-- The rule is an uncorrelated subquery: the plan shows it as one hashed SubPlan, run once (loops=1).
create function tests.plan(p_sql text) returns text language plpgsql as $$
declare r record; t text := '';
begin
  for r in execute 'explain (analyze, costs off, timing off) ' || p_sql loop t := t || r."QUERY PLAN" || E'\n'; end loop;
  return t;
end;
$$;
grant execute on function tests.plan(text) to authenticated;
set local role authenticated;
select tests.as_user('32000000-0000-4000-8000-0000000000a1');
select matches(tests.plan('select count(*) from public.invoices'), 'hashed SubPlan 1.*SubPlan 1\s+->\s+ProjectSet \(actual rows=\d+ loops=1\)',
  'invoices: the module rule runs once per query (hashed SubPlan, loops=1)');
select matches(tests.plan('select count(*) from public.invoice_lines'), 'hashed SubPlan 1.*SubPlan 1\s+->\s+ProjectSet \(actual rows=\d+ loops=1\)',
  'invoice lines: the same');
reset role;

-- ================================================================== the catalogue
select is(
  (select string_agg(c.table_name, ', ' order by c.table_name) from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.column_name = 'tenant_id'
      and not (c.table_name = any (tests.ap_tables() || tests.ap_server_only_tables() || tests.org_tables()))),
  null, 'every table holding organisation data is classified: accounts payable, server-only accounts payable, or organisation-wide');
select is(
  (select string_agg(t, ', ') from unnest(tests.ap_tables()) as t
    where not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t and p.permissive = 'RESTRICTIVE'
                        and p.cmd = 'ALL' and p.qual like '%module_tenants(''ap''::text)%' and p.with_check like '%module_tenants(''ap''::text)%')),
  null, 'every accounts payable table people can reach has the module rule, for reading and writing');
select is(
  (select string_agg(t, ', ') from unnest(tests.ap_server_only_tables()) as t
    where has_table_privilege('authenticated', 'public.' || t, 'select') or has_table_privilege('anon', 'public.' || t, 'select')
       or exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t)),
  null, 'the server-only accounts payable tables: no grants and no policies, so nobody signed in reaches them');
select ok(exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'invoice_events' and permissive = 'RESTRICTIVE'
                    and qual like '%invoice_id IS NULL%module_tenants(''ap''::text)%'), 'the audit trail hides invoice entries without the module');

select * from finish();
rollback;
