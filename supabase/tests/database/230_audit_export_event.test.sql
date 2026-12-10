-- Migration 0036: recording an audit-trail export (invoice.audit_exported) through log_event().
-- Each test name says who tries what, and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'exp_admin@example.test'),
  ('dddddddd-0000-4000-8000-0000000000a2', 'exp_approver@example.test'),
  ('dddddddd-0000-4000-8000-0000000000a3', 'exp_viewer@example.test'),
  ('dddddddd-0000-4000-8000-0000000000c1', 'exp_holder@example.test'),
  ('dddddddd-0000-4000-8000-0000000000b1', 'exp_other@example.test');
insert into public.tenants (id, name, slug) values
  ('dddddddd-0000-4000-8000-000000000001', 'Export A', 'export-a'),
  ('dddddddd-0000-4000-8000-000000000002', 'Export B', 'export-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'dddddddd-0000-4000-8000-000000000001', 'admin'),
  ('dddddddd-0000-4000-8000-0000000000a2', 'dddddddd-0000-4000-8000-000000000001', 'approver'),
  ('dddddddd-0000-4000-8000-0000000000a3', 'dddddddd-0000-4000-8000-000000000001', 'viewer'),
  ('dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-000000000001', 'budget_holder'),
  ('dddddddd-0000-4000-8000-0000000000b1', 'dddddddd-0000-4000-8000-000000000002', 'admin');
insert into public.invoices (id, tenant_id, source, status, supplier_name_raw, invoice_number) values
  ('dddddddd-0000-4000-8000-0000000000f1', 'dddddddd-0000-4000-8000-000000000001', 'upload', 'needs_review', 'Export Supplier Ltd', 'EX-1');
-- The budget holder has a pending request for this invoice, so can_view_invoice() is true for them: the
-- export must still be refused, because it is for staff only.
insert into public.departments (id, tenant_id, name) values ('dddddddd-0000-4000-8000-0000000000d1', 'dddddddd-0000-4000-8000-000000000001', 'Marketing');
insert into public.approval_requests (tenant_id, invoice_id, requested_by, assignee, department_id) values
  ('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'dddddddd-0000-4000-8000-0000000000a1', 'dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-0000000000d1');

set local role authenticated;

-- ================================================================== staff can record their export
select tests.as_user('dddddddd-0000-4000-8000-0000000000a3');
select lives_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "csv"}')$$,
  'viewer: record a CSV export -> ALLOWED');
select lives_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "print", "summary": "free text", "note": "x"}')$$,
  'viewer: record a print view, with extra fields -> ALLOWED');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "pdf"}')$$,
  '22023', 'Say which format was exported: csv or print.', 'viewer: an unknown format -> REFUSED');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.coding_changed', '{"summary": "x"}')$$,
  '42501', 'insufficient privilege', 'viewer: any other event type -> REFUSED (unchanged)');
select tests.as_user('dddddddd-0000-4000-8000-0000000000a2');
select lives_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "csv"}')$$,
  'approver: record a CSV export -> ALLOWED');
select tests.as_user('dddddddd-0000-4000-8000-0000000000a1');
select lives_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "print"}')$$,
  'admin: record a print view -> ALLOWED');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.file_deleted', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge the retention job''s file_deleted event -> REFUSED (now system-only)');

-- ================================================================== nobody else can
select tests.as_user('dddddddd-0000-4000-8000-0000000000c1');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "csv"}')$$,
  '42501', 'insufficient privilege', 'budget holder with a request for this invoice: record an export -> REFUSED');
select tests.as_user('dddddddd-0000-4000-8000-0000000000b1');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "csv"}')$$,
  '42501', 'insufficient privilege', 'another organisation''s admin: record an export -> REFUSED');
select tests.as_user('dddddddd-0000-4000-8000-0000000000a3', 'aal1');
select throws_ok($$select public.log_event('dddddddd-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000f1', 'invoice.audit_exported', '{"format": "csv"}')$$,
  '42501', 'two-step verification required', 'viewer without two-step verification: record an export -> REFUSED');

reset role;
-- ================================================================== what was recorded
select results_eq(
  $$select actor_id::text, detail::text from public.invoice_events
    where invoice_id = 'dddddddd-0000-4000-8000-0000000000f1' and event_type = 'invoice.audit_exported' order by id$$,
  $$values ('dddddddd-0000-4000-8000-0000000000a3', '{"format": "csv", "summary": "Audit trail exported as CSV"}'),
           ('dddddddd-0000-4000-8000-0000000000a3', '{"format": "print", "summary": "Audit trail opened for printing"}'),
           ('dddddddd-0000-4000-8000-0000000000a2', '{"format": "csv", "summary": "Audit trail exported as CSV"}'),
           ('dddddddd-0000-4000-8000-0000000000a1', '{"format": "print", "summary": "Audit trail opened for printing"}')$$,
  'each export is recorded with who and which format; the detail is built by the database (free text dropped)');

select * from finish();
rollback;
