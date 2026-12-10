-- Department approver portal (phase 2, migrations 0029 and 0030). Each test name says what is attempted and
-- what happens. Budget holders: h1 (Marketing), h2 (Facilities), bh (another tenant).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
create function tests.rows_updated(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function tests.rows_updated(text) to authenticated;
-- Rows the CURRENT user can see in every table a signed-in user has any grant on (memberships and tenants
-- apart): the list is read from the catalogue, so a table added later is covered too.
create function tests.visible_rows() returns table (tbl text, n bigint) language plpgsql as $$
declare t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where ns.nspname = 'public' and c.relkind = 'r' and c.relname <> 'memberships'
      and has_any_column_privilege('authenticated', c.oid, 'SELECT')
  loop
    tbl := t;
    execute format('select count(*) from public.%I', t) into n;
    return next;
  end loop;
end;
$$;
grant execute on function tests.visible_rows() to authenticated;

-- ------------------------------------------------------------------ fixtures (as the server)
insert into auth.users (id, email, raw_user_meta_data) values
  ('99999999-0000-4000-8000-0000000000a1', 'dep_admin@example.test', '{"full_name": "Ada Admin"}'),
  ('99999999-0000-4000-8000-0000000000a2', 'dep_approver@example.test', '{"full_name": "Ann Approver"}'),
  ('99999999-0000-4000-8000-0000000000a3', 'dep_approver2@example.test', '{"full_name": "Abe Approver"}'),
  ('99999999-0000-4000-8000-0000000000a4', 'dep_viewer@example.test', '{"full_name": "Val Viewer"}'),
  ('99999999-0000-4000-8000-0000000000c1', 'dep_holder@example.test', '{"full_name": "Holly Holder"}'),
  ('99999999-0000-4000-8000-0000000000c2', 'dep_holder2@example.test', '{"full_name": "Hal Holder"}'),
  ('99999999-0000-4000-8000-0000000000b1', 'dep_other_admin@example.test', '{}'),
  ('99999999-0000-4000-8000-0000000000b2', 'dep_other_holder@example.test', '{}');
insert into public.tenants (id, name, slug) values
  ('99999999-0000-4000-8000-000000000001', 'Department A', 'department-a'),
  ('99999999-0000-4000-8000-000000000002', 'Department B', 'department-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('99999999-0000-4000-8000-0000000000a1', '99999999-0000-4000-8000-000000000001', 'admin'),
  ('99999999-0000-4000-8000-0000000000a2', '99999999-0000-4000-8000-000000000001', 'approver'),
  ('99999999-0000-4000-8000-0000000000a3', '99999999-0000-4000-8000-000000000001', 'approver'),
  ('99999999-0000-4000-8000-0000000000a4', '99999999-0000-4000-8000-000000000001', 'viewer'),
  ('99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-000000000001', 'budget_holder'),
  ('99999999-0000-4000-8000-0000000000c2', '99999999-0000-4000-8000-000000000001', 'budget_holder'),
  ('99999999-0000-4000-8000-0000000000b1', '99999999-0000-4000-8000-000000000002', 'admin'),
  ('99999999-0000-4000-8000-0000000000b2', '99999999-0000-4000-8000-000000000002', 'budget_holder');
insert into public.departments (id, tenant_id, name) values
  ('99999999-0000-4000-8000-0000000000d1', '99999999-0000-4000-8000-000000000001', 'Marketing'),
  ('99999999-0000-4000-8000-0000000000d2', '99999999-0000-4000-8000-000000000001', 'Facilities'),
  ('99999999-0000-4000-8000-0000000000d9', '99999999-0000-4000-8000-000000000002', 'Operations');
insert into public.department_members (department_id, tenant_id, user_id) values
  ('99999999-0000-4000-8000-0000000000d1', '99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000c1'),
  ('99999999-0000-4000-8000-0000000000d2', '99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000c2'),
  ('99999999-0000-4000-8000-0000000000d9', '99999999-0000-4000-8000-000000000002', '99999999-0000-4000-8000-0000000000b2');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('99999999-0000-4000-8000-0000000000e1', '99999999-0000-4000-8000-000000000001', 'x-dep', 'Brightwell Packaging Ltd'),
  ('99999999-0000-4000-8000-0000000000e9', '99999999-0000-4000-8000-000000000002', 'x-dep-b', 'Other Supplier Ltd');

-- f1 approve path; f2 reject path; f3 coded by h1; f4 not checked; f5 on hold; f6 never requested;
-- f7 cancelled by AP; f8 rejected by AP; f9 sent back by AP; fa assigned to h2 who is then removed.
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, supplier_name_raw, invoice_number, invoice_date, due_date,
                             net, vat, gross, nominal_suggested, confidence, coded_by, held_at, held_by, hold_note, file_path, error, checks) values
  ('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1001', '2026-11-20', '2026-12-20',
   100, 20, 120, '5010', 97, null, null, null, null, '99999999-0000-4000-8000-000000000001/f1', 'Internal note for AP',
   '{"results": [{"check": "bank", "result": "fail", "label": "Bank details differ", "reason": "The bank details differ from the account on file"}, {"check": "totals", "result": "pass", "label": "Totals reconcile", "reason": "ok"}]}'),
  ('99999999-0000-4000-8000-0000000000f2', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1002', '2026-11-21', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f3', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1003', '2026-11-22', null, 50, 10, 60, '5010', 97, '99999999-0000-4000-8000-0000000000c1', null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f4', '99999999-0000-4000-8000-000000000001', 'upload', 'needs_review', null, '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1004', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f5', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1005', '2026-11-22', null, 50, 10, 60, '5010', 97, null, now(), '99999999-0000-4000-8000-0000000000a1', 'Calling supplier', null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1006', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, '99999999-0000-4000-8000-000000000001/f6', null, '{}'),
  ('99999999-0000-4000-8000-0000000000f7', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1007', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f8', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1008', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f9', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1009', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000fa', '99999999-0000-4000-8000-000000000001', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'BW-1010', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}'),
  ('99999999-0000-4000-8000-0000000000f0', '99999999-0000-4000-8000-000000000002', 'upload', 'ready', now(), '99999999-0000-4000-8000-0000000000e9', 'Other Supplier Ltd', 'OT-1', '2026-11-22', null, 50, 10, 60, '5010', 97, null, null, null, null, null, null, '{}');
insert into public.invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_amount, net, vat, vat_rate, nominal) values
  ('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000f1', 1, 'Corrugated boxes', 4, 25, 100, 20, 20, '5010');
insert into public.invoice_bank_details (invoice_id, tenant_id, bank_encrypted, key_version, bank_hash, hash_key_version, display) values
  ('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-000000000001', 'synthetic', 1, 'h-dep', 1, 'Sort code 99-01-23, account ending 5678');
insert into public.invoice_events (tenant_id, invoice_id, actor_type, event_type, detail) values
  ('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000f1', 'system', 'invoice.checked', '{"summary": "Flagged: bank details differ"}');

select has_table('public', 'approval_requests', 'approval requests are recorded');
select has_table('public', 'email_outbox', 'emails go through an outbox');

set local role authenticated;

-- ================================================================== who may send for approval
select tests.as_user('99999999-0000-4000-8000-0000000000a4');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'You do not have permission to do this.', 'viewer: send for approval -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Invoice not found.', 'budget holder: send an invoice for approval (to themselves) -> REFUSED (not found)');
select tests.as_user('99999999-0000-4000-8000-0000000000b1');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Invoice not found.', 'admin of another tenant: send for approval -> REFUSED (not found)');
select tests.as_user('99999999-0000-4000-8000-0000000000a2', 'aal1');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Two-step verification is required.', 'approver without two-step verification: send for approval -> REFUSED');

-- ================================================================== what must be true to send
select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f4', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Only an invoice awaiting approval, with its checks run, can be sent for approval.', 'approver: send an unchecked invoice -> REFUSED');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f5', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Release the hold before sending the invoice for approval.', 'approver: send an invoice on hold -> REFUSED');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-0000000000a3', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'Choose a budget holder in this organisation.', 'approver: send to an approver instead of a budget holder -> REFUSED');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-0000000000b2', '99999999-0000-4000-8000-0000000000d9', null)$$,
  '42501', 'Choose a budget holder in this organisation.', 'approver: send to another tenant''s budget holder -> REFUSED');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d2', null)$$,
  '42501', 'Choose one of that budget holder''s departments.', 'approver: send to a budget holder under a department that is not theirs -> REFUSED');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f3', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', null)$$,
  '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.', 'approver: send to the person who coded the invoice -> REFUSED');
select is((select count(*) from public.approval_requests), 0::bigint, 'refused requests leave nothing behind');

-- ================================================================== sending
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1', 'Over the usual spend for this supplier')$$,
  'approver: send an invoice to the Marketing budget holder, with a note -> ALLOWED');
select ok((select state = 'pending' and requested_by = '99999999-0000-4000-8000-0000000000a2' and note = 'Over the usual spend for this supplier'
           from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f1'), '...the request is pending, with who sent it and the note');
select ok((select actor_id = '99999999-0000-4000-8000-0000000000a2' and detail->>'summary' = 'Sent to Marketing for approval'
           from public.invoice_events where invoice_id = '99999999-0000-4000-8000-0000000000f1' and event_type = 'invoice.approval_requested'),
  '...and it is in the audit trail');
select throws_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f1', '99999999-0000-4000-8000-0000000000c2', '99999999-0000-4000-8000-0000000000d2', null)$$,
  '42501', 'This invoice is already waiting for approval from Marketing.', 'approver: send the same invoice again -> REFUSED');

-- ================================================================== while a request is pending
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select is(public.why_cannot_approve('99999999-0000-4000-8000-0000000000f1'), 'Waiting for approval from Marketing.', 'admin: the approve button says it is waiting for Marketing');
select throws_ok($$select public.approve_invoice('99999999-0000-4000-8000-0000000000f1')$$, '42501', 'Waiting for approval from Marketing.', 'admin: approve while waiting -> REFUSED');
select throws_ok($$update public.invoices set nominal_suggested = '7400' where id = '99999999-0000-4000-8000-0000000000f1'$$, '42501',
  'This invoice is waiting for approval from Marketing. Cancel the request before changing it.', 'admin: recode while waiting -> REFUSED');
select throws_ok($$update public.invoice_lines set nominal = '7400' where invoice_id = '99999999-0000-4000-8000-0000000000f1'$$, '42501',
  'This invoice is waiting for approval from Marketing. Cancel the request before changing it.', 'admin: edit a line while waiting -> REFUSED');

-- ================================================================== what a budget holder can read: nothing directly
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select is((select coalesce(sum(n), 0) from tests.visible_rows()), 0::numeric,
  'budget holder: read any tenant table directly (invoices, lines, bank details, events, requests, suppliers, ...) -> nothing visible');
select is((select count(*) from public.memberships), 1::bigint, 'budget holder: read memberships -> only their own');
select is((select count(*) from public.tenants), 1::bigint, 'budget holder: read tenants -> only their own organisation');
select throws_ok($$select * from public.email_outbox$$, '42501', null, 'budget holder: read the email outbox -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000a4');
select ok((select n from tests.visible_rows() where tbl = 'invoices') > 0, 'viewer (control): staff still read invoices');
select throws_ok($$select * from public.email_outbox$$, '42501', null, 'viewer: read the email outbox -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select throws_ok($$select * from public.email_outbox$$, '42501', null, 'admin: read the email outbox -> REFUSED (server only)');

-- ================================================================== what the portal returns
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select is((select count(*) from public.portal_requests()), 1::bigint, 'budget holder: their requests -> the one sent to them');
select ok((select supplier = 'Brightwell Packaging Ltd' and invoice_number = 'BW-1001' and gross = 120 and department = 'Marketing' and requested_by = 'Ann Approver' and state = 'pending'
           from public.portal_requests()), '...with the supplier, number, total, department, who sent it and its state');
select ok((select (public.portal_invoice(request_id))->'invoice'->>'invoiceNumber' = 'BW-1001' from public.portal_requests()), 'budget holder: open their request -> the invoice');
select ok((select (public.portal_invoice(request_id))->'lines'->0->>'description' = 'Corrugated boxes' from public.portal_requests()), '...with its lines');
select is((select (public.portal_invoice(request_id))->'invoice'->'checks' from public.portal_requests()),
  '[{"check": "bank", "result": "fail"}, {"check": "totals", "result": "pass"}]'::jsonb, '...and each check''s result, never its label or reason');
select ok((select (public.portal_invoice(request_id))::text not like '%ending 5678%' and (public.portal_invoice(request_id))::text not like '%differ%'
                  and (public.portal_invoice(request_id))::text not like '%Internal note%' and (public.portal_invoice(request_id))::text not like '%confidence%'
           from public.portal_requests()), '...never the bank details, check reasons, internal errors or model confidence');
select is((select array(select jsonb_object_keys((public.portal_invoice(request_id))->'invoice') order by 1) from public.portal_requests()),
  array['checks', 'currency', 'docType', 'dueDate', 'gross', 'hasDocument', 'invoiceDate', 'invoiceNumber', 'net', 'status', 'supplier', 'vat'],
  '...the invoice part holds exactly the agreed fields');
select ok((select public.portal_document_path(request_id) = '99999999-0000-4000-8000-000000000001/f1' from public.portal_requests()), 'budget holder: open the document of their request -> allowed');
select is((select count(*) from public.tenant_member_names('99999999-0000-4000-8000-000000000001')), 2::bigint, 'budget holder: member names -> only themselves and who sent them requests');
select is((select count(*) from public.tenant_approvers('99999999-0000-4000-8000-000000000001')), 0::bigint, 'budget holder: list the approvers -> nothing');
select is((select count(*) from public.tenant_budget_holders('99999999-0000-4000-8000-000000000001')), 0::bigint, 'budget holder: list the budget holders -> nothing');

-- Another budget holder, staff, another tenant and no two-step verification: all "not found".
select tests.as_user('99999999-0000-4000-8000-0000000000c2');
select is((select count(*) from public.portal_requests()), 0::bigint, 'another budget holder: their requests -> none');
select throws_ok(format('select public.portal_invoice(%L)', (select id from public.approval_requests limit 1)), '42501', 'Request not found.',
  'another budget holder: open someone else''s request -> REFUSED (not found)');
select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select throws_ok(format('select public.portal_invoice(%L)', (select id from public.approval_requests limit 1)), '42501', 'Request not found.',
  'the approver who sent it: open it through the portal -> REFUSED (portal is for the budget holder)');
select tests.as_user('99999999-0000-4000-8000-0000000000b2');
select is((select count(*) from public.portal_requests()), 0::bigint, 'budget holder of another tenant: requests -> none');
select tests.as_user('99999999-0000-4000-8000-0000000000c1', 'aal1');
select is((select count(*) from public.portal_requests()), 0::bigint, 'budget holder without two-step verification: requests -> none');
select throws_ok($$select public.portal_invoice(gen_random_uuid())$$, '42501', 'Two-step verification is required.',
  'budget holder without two-step verification: open a request -> REFUSED');

-- ================================================================== a budget holder cannot use AP's functions or write anything
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select throws_ok($$select public.approve_invoice('99999999-0000-4000-8000-0000000000f1')$$, '42501', 'Invoice not found.', 'budget holder: AP approve -> REFUSED');
select throws_ok($$select public.reject_invoice('99999999-0000-4000-8000-0000000000f1', 'no')$$, '42501', 'Invoice not found.', 'budget holder: AP reject -> REFUSED');
select throws_ok($$select public.verify_bank_details('99999999-0000-4000-8000-0000000000f1', 'other', 'x')$$, '42501', 'Invoice not found.', 'budget holder: verify bank details -> REFUSED');
select throws_ok($$select public.log_event('99999999-0000-4000-8000-000000000001', null, 'xero.connected', '{"summary": "x"}')$$, '42501', 'insufficient privilege', 'budget holder: write an audit event -> REFUSED');
select is(tests.rows_updated($$update public.invoices set nominal_suggested = '7400'$$), 0::bigint, 'budget holder: update invoices directly -> nothing changes');
select throws_ok($$insert into public.approval_requests (tenant_id, invoice_id, requested_by, assignee, department_id) values ('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000f6', '99999999-0000-4000-8000-0000000000a2', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1')$$,
  '42501', null, 'budget holder: create a request directly -> REFUSED');
select throws_ok($$update public.approval_requests set state = 'approved'$$, '42501', null, 'budget holder: mark a request approved directly -> REFUSED');

-- ================================================================== deciding
select tests.as_user('99999999-0000-4000-8000-0000000000c2');
select throws_ok(format('select public.department_approve(%L)', (select id from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f1')), '42501', 'Request not found.',
  'another budget holder: approve someone else''s request -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select throws_ok($$select public.department_reject((select request_id from public.portal_requests() limit 1), '  ')$$, '22023', 'Add a comment saying why you are rejecting this invoice.',
  'budget holder: reject without a comment -> REFUSED');
select is(public.department_approve((select request_id from public.portal_requests() limit 1), 'Within the campaign budget'), 'approved',
  'budget holder: approve, with a comment -> ALLOWED');
select throws_ok($$select public.department_approve((select request_id from public.portal_requests() limit 1))$$, '42501', 'This request has already been decided or was cancelled.',
  'budget holder: approve the same request again -> REFUSED');
reset role;
select ok((select state = 'approved' and decision_comment = 'Within the campaign budget' and decided_at is not null from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f1'),
  'the request is approved, with the comment and time');
select ok((select kind = 'department' and decision = 'approved' and approver_id = '99999999-0000-4000-8000-0000000000c1' and request_id is not null
           from public.invoice_approvals where invoice_id = '99999999-0000-4000-8000-0000000000f1'), '...recorded as a department approval, linked to the request');
select ok((select status = 'ready' and approver_id is null and approved_at is null from public.invoices where id = '99999999-0000-4000-8000-0000000000f1'),
  '...which does not approve the invoice: AP still approves and posts');
select is((select array_agg(detail->>'template' order by id) from public.invoice_events where invoice_id = '99999999-0000-4000-8000-0000000000f1' and event_type = 'invoice.approval_email_queued'),
  array['approval_requested', 'approval_decided'], 'the request and decision emails were queued, and that is audited');
select is((select count(*) from public.jobs where type = 'email.send' and payload->>'requestId' = (select id::text from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f1')),
  2::bigint, '...as two email jobs');
set local role authenticated;
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select is(public.why_cannot_approve('99999999-0000-4000-8000-0000000000f1'), null, 'admin: after the department approval, AP can approve');
select lives_ok($$select public.approve_invoice('99999999-0000-4000-8000-0000000000f1', null, false)$$, 'admin: approve -> ALLOWED');
select ok((select count(*) = 2 and bool_or(kind = 'ap') and bool_or(kind = 'department') from public.invoice_approvals where invoice_id = '99999999-0000-4000-8000-0000000000f1'),
  '...both approvals are recorded, each with its type');

-- Rejection: back to AP as needs review with the reason.
select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f2', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1')$$, 'approver: send a second invoice');
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select is(public.department_reject((select request_id from public.portal_requests() where invoice_number = 'BW-1002'), 'Not our budget'), 'rejected', 'budget holder: reject with a comment -> ALLOWED');
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select ok((select status = 'needs_review' and error = 'Rejected by Marketing: Not our budget' from public.invoices where id = '99999999-0000-4000-8000-0000000000f2'),
  '...the invoice is back with AP as needs review, with the reason');
select ok((select kind = 'department' and decision = 'rejected' and comment = 'Not our budget' from public.invoice_approvals where invoice_id = '99999999-0000-4000-8000-0000000000f2'),
  '...recorded as a department rejection');
select lives_ok($$select public.reject_invoice('99999999-0000-4000-8000-0000000000f2', 'Rejected after Marketing''s decision')$$, 'admin: then rejects it outright -> ALLOWED');

-- ================================================================== cancelling
select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f7', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1')$$, 'approver: send another');
select tests.as_user('99999999-0000-4000-8000-0000000000a3');
select throws_ok($$select public.cancel_department_request((select id from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f7'), 'mine now')$$, '42501',
  'Only the person who sent this request, or an admin, can cancel it.', 'another approver: cancel it -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select throws_ok($$select public.cancel_department_request((select id from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f7'), '')$$, '22023',
  'Add a comment saying why the request is cancelled.', 'admin: cancel without a comment -> REFUSED');
select is(public.cancel_department_request((select id from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f7'), 'Approved by the CFO instead'), 'cancelled',
  'admin: cancel with a comment -> ALLOWED');
select is(tests.rows_updated($$update public.invoices set nominal_suggested = '7400' where id = '99999999-0000-4000-8000-0000000000f7'$$), 1::bigint, '...and the invoice can be edited again');
select tests.as_user('99999999-0000-4000-8000-0000000000c1');
select throws_ok($$select public.department_approve((select request_id from public.portal_requests() where invoice_number = 'BW-1007'))$$, '42501',
  'This request has already been decided or was cancelled.', 'budget holder: approve a cancelled request -> REFUSED');

select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f8', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1')$$, 'approver: send one more');
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000f9', '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000d1')$$, 'approver: and another');
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select lives_ok($$select public.reject_invoice('99999999-0000-4000-8000-0000000000f8', 'Duplicate')$$, 'admin: reject an invoice that is waiting for Marketing -> ALLOWED');
select is((select state from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f8'), 'cancelled', '...its request is cancelled');
select lives_ok($$select public.send_back_to_review('99999999-0000-4000-8000-0000000000f9', 'Wrong supplier')$$, 'admin: send back an invoice that is waiting -> ALLOWED');
select is((select state from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f9'), 'cancelled', '...its request is cancelled');
select is((select count(*) from public.invoice_events where invoice_id in ('99999999-0000-4000-8000-0000000000f7', '99999999-0000-4000-8000-0000000000f8', '99999999-0000-4000-8000-0000000000f9')
           and event_type = 'invoice.approval_request_cancelled'), 3::bigint, 'every cancellation is audited');

-- ================================================================== people
select tests.as_user('99999999-0000-4000-8000-0000000000a2');
select is((select count(*) from public.tenant_budget_holders('99999999-0000-4000-8000-000000000001')), 2::bigint, 'approver: list budget holders for the picker -> both');
select lives_ok($$select public.request_department_approval('99999999-0000-4000-8000-0000000000fa', '99999999-0000-4000-8000-0000000000c2', '99999999-0000-4000-8000-0000000000d2')$$, 'approver: send to the Facilities budget holder');
select throws_ok($$select public.remove_budget_holder('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000c2')$$, '42501', 'Only an admin can remove budget holders.', 'approver: remove a budget holder -> REFUSED');
select throws_ok($$select public.authorize_budget_holder_invite('99999999-0000-4000-8000-000000000001', 'new@example.test', 'New Person', 'Finance')$$, '42501', 'Only an admin can invite budget holders.', 'approver: invite a budget holder -> REFUSED');
select tests.as_user('99999999-0000-4000-8000-0000000000a1');
select is(public.remove_budget_holder('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000c2'), 'removed', 'admin: remove a budget holder -> ALLOWED');
select is((select state from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000fa'), 'cancelled', '...their pending request is cancelled');
select is((select count(*) from public.memberships where user_id = '99999999-0000-4000-8000-0000000000c2'), 0::bigint, '...and they are no longer a member');
select throws_ok($$select public.authorize_budget_holder_invite('99999999-0000-4000-8000-000000000001', 'not-an-email', 'New Person', 'Finance')$$, '22023', 'Enter a valid email address.', 'admin: invite with an invalid email -> REFUSED');
select throws_ok($$select public.authorize_budget_holder_invite('99999999-0000-4000-8000-000000000001', 'DEP_VIEWER@example.test', 'Val', 'Finance')$$, '42501', 'That person is already a member of this organisation.', 'admin: invite an existing member -> REFUSED');
select isnt(public.authorize_budget_holder_invite('99999999-0000-4000-8000-000000000001', 'new@example.test', 'New Person', 'Finance'), null, 'admin: invite a new budget holder to a new department -> ALLOWED');
select is((select count(*) from public.departments where tenant_id = '99999999-0000-4000-8000-000000000001' and name = 'Finance'), 1::bigint, '...the department is created');
select is((select count(*) from public.invoice_events where tenant_id = '99999999-0000-4000-8000-000000000001' and event_type in ('tenant.budget_holder_invited', 'tenant.budget_holder_removed')), 2::bigint,
  'inviting and removing are audited');

-- ================================================================== audit events cannot be forged
select throws_ok($$select public.log_event('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000f6', 'invoice.department_approved', '{"summary": "x"}')$$, '42501', 'that event type is written by the system',
  'admin: forge invoice.department_approved -> REFUSED');
select throws_ok($$select public.log_event('99999999-0000-4000-8000-000000000001', '99999999-0000-4000-8000-0000000000f6', 'invoice.approval_requested', '{"summary": "x"}')$$, '42501', 'that event type is written by the system',
  'admin: forge invoice.approval_requested -> REFUSED');
select throws_ok($$select public.log_event('99999999-0000-4000-8000-000000000001', null, 'tenant.budget_holder_invited', '{"summary": "x"}')$$, '42501', 'that event type is written by the system',
  'admin: forge tenant.budget_holder_invited -> REFUSED');

-- ================================================================== requests are append-only, even for the server
reset role;
select throws_ok($$update public.approval_requests set note = 'changed' where invoice_id = '99999999-0000-4000-8000-0000000000f1'$$, '42501', 'a recorded approval request cannot be changed', 'server: change a request''s note -> REFUSED');
select throws_ok($$update public.approval_requests set assignee = '99999999-0000-4000-8000-0000000000a1' where invoice_id = '99999999-0000-4000-8000-0000000000f1'$$, '42501', 'a recorded approval request cannot be changed', 'server: change who it was sent to -> REFUSED');
select throws_ok($$update public.approval_requests set state = 'rejected', decision_comment = 'x' where invoice_id = '99999999-0000-4000-8000-0000000000f1'$$, '42501', 'a decided or cancelled approval request cannot change', 'server: change a decided request -> REFUSED');
select throws_ok($$delete from public.approval_requests where invoice_id = '99999999-0000-4000-8000-0000000000f1'$$, '42501', 'approval_requests is append-only (DELETE not permitted)', 'server: delete a request -> REFUSED');

select * from finish();
rollback;
