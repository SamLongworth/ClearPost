-- Every way we know of for a signed-in approver or admin to get around "statuses and checks are decided
-- by code": direct inserts and updates, upserts, two-step status changes, edits after the checks, the
-- tables and functions the app exposes, and forged audit events. Each test name says what happens.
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

-- ------------------------------------------------------------------ fixtures (as the server)
insert into auth.users (id, email) values
  ('44444444-0000-4000-8000-0000000000a1', 'bypass_admin@example.test'),
  ('44444444-0000-4000-8000-0000000000a2', 'bypass_approver@example.test');
insert into public.tenants (id, name, slug) values
  ('44444444-0000-4000-8000-000000000001', 'Bypass A', 'bypass-a'),
  ('44444444-0000-4000-8000-000000000002', 'Bypass B', 'bypass-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('44444444-0000-4000-8000-0000000000a1', '44444444-0000-4000-8000-000000000001', 'admin'),
  ('44444444-0000-4000-8000-0000000000a2', '44444444-0000-4000-8000-000000000001', 'approver');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  (gen_random_uuid(), '44444444-0000-4000-8000-000000000001', 'x-bypass', 'Bypass Supplier Ltd')
  on conflict do nothing;
insert into public.invoices (id, tenant_id, source, status, checked_at, gross, checks) values
  ('44444444-0000-4000-8000-0000000000f1', '44444444-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), 120, '{"label":"Check coding"}'),
  ('44444444-0000-4000-8000-0000000000f2', '44444444-0000-4000-8000-000000000001', 'upload', 'flagged', now(), 120, '{"label":"Bank details differ"}'),
  ('44444444-0000-4000-8000-0000000000f3', '44444444-0000-4000-8000-000000000001', 'upload', 'needs_review', null, 120, '{}'),
  ('44444444-0000-4000-8000-0000000000f4', '44444444-0000-4000-8000-000000000001', 'upload', 'received', null, null, '{}'),
  ('44444444-0000-4000-8000-0000000000f5', '44444444-0000-4000-8000-000000000001', 'upload', 'ready', now(), 120, '{"label":"5 of 5 passed"}'),
  ('44444444-0000-4000-8000-0000000000f6', '44444444-0000-4000-8000-000000000001', 'upload', 'approved', now(), 120, '{"label":"5 of 5 passed"}'),
  ('44444444-0000-4000-8000-0000000000f7', '44444444-0000-4000-8000-000000000001', 'upload', 'flagged', now(), 120, '{"label":"Possible duplicate"}'),
  ('44444444-0000-4000-8000-0000000000f8', '44444444-0000-4000-8000-000000000001', 'upload', 'ready', now(), 120, '{"label":"5 of 5 passed"}'),
  ('44444444-0000-4000-8000-0000000000b1', '44444444-0000-4000-8000-000000000002', 'upload', 'ready', now(), 120, '{"label":"5 of 5 passed"}');
update public.invoices set supplier_id = (select id from public.suppliers where xero_contact_id = 'x-bypass'), nominal_suggested = '5010' where tenant_id = '44444444-0000-4000-8000-000000000001';
insert into public.invoice_lines (id, tenant_id, invoice_id, line_no, net, nominal) values
  ('44444444-0000-4000-8000-0000000000c1', '44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f1', 1, 100, '5010');

-- What signed-in users can call at all. A new callable function fails this test until it is reviewed.
select set_eq(
  $$select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
      and p.prorettype <> 'trigger'::regtype$$,
  array['approve_invoice', 'assign_invoice', 'can_view_invoice', 'has_role', 'hold_invoice', 'is_aal2', 'is_member', 'log_event', 'posting_xero_message', 'reject_invoice', 'retry_posting',
        'release_hold', 'send_back_to_review', 'tenant_approvers', 'tenant_member_names', 'verify_bank_details', 'why_cannot_approve', 'acknowledge_xero_bank_change',
        -- department approval (phase 2)
        'is_staff', 'request_department_approval', 'cancel_department_request', 'department_approve', 'department_reject',
        'portal_requests', 'portal_invoice', 'portal_document_path', 'tenant_budget_holders', 'authorize_budget_holder_invite', 'remove_budget_holder',
        'rename_department', 'set_budget_holder_department',
        -- email intake (stage C): the address, admins with two-step verification only (240-series test 250)
        'inbound_token_for_admin',
        -- team management (migration 0044, test 290)
        'tenant_members_admin', 'authorize_staff_invite', 'set_member_role', 'set_member_name', 'remove_member', 'current_member_name',
        -- a new email intake address (migration 0045, test 300)
        'rotate_inbound_token',
        -- module entitlements (migration 0047, test 310): answer only for the caller's own organisations
        'has_module', 'module_tenants',
        -- restoring a dropped document (migration 0052, test 350)
        'restore_dropped_invoice'],
  'users can call only the reviewed functions (role checks, member names, log_event, the decision functions)');
select is((select count(*) from information_schema.views where table_schema = 'public'), 0::bigint, 'the app exposes no views');

-- ================================================================== as an APPROVER
select set_config('request.jwt.claims', '{"sub":"44444444-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

-- Creating an invoice in a decided state
select throws_ok($$insert into public.invoices (tenant_id, source, status) values ('44444444-0000-4000-8000-000000000001', 'upload', 'ready')$$, '42501', null,
  'approver: insert a new invoice as ready -> REFUSED');
select throws_ok($$insert into public.invoices (tenant_id, source, status) values ('44444444-0000-4000-8000-000000000001', 'upload', 'approved')$$, '42501', null,
  'approver: insert a new invoice as approved -> REFUSED');
select throws_ok($$insert into public.invoices (tenant_id, source, checks) values ('44444444-0000-4000-8000-000000000001', 'upload', '{"results":[{"check":"bank","result":"pass"}],"label":"5 of 5 passed"}')$$, '42501', null,
  'approver: insert a new invoice with passed checks -> REFUSED');
select throws_ok($$insert into public.invoices (id, tenant_id, source) values ('44444444-0000-4000-8000-0000000000f2', '44444444-0000-4000-8000-000000000001', 'upload')
                   on conflict (id) do update set status = 'ready'$$, '42501', null,
  'approver: upsert over a flagged invoice to make it ready -> REFUSED');

-- Changing status or checks directly
select throws_ok($$update public.invoices set status = 'ready' where id = '44444444-0000-4000-8000-0000000000f1'$$, '42501', null,
  'approver: update needs review -> ready -> REFUSED');
select throws_ok($$update public.invoices set checks = '{"label":"5 of 5 passed"}' where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: overwrite the checks of a flagged invoice -> REFUSED');
select throws_ok($$update public.invoices set error = 'All fine' where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: overwrite the flagged reason -> REFUSED');
select throws_ok($$update public.invoices set checked_at = null where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: clear checked_at to get the invoice re-checked -> REFUSED');
select throws_ok($$update public.invoices set status = 'posted' where id = '44444444-0000-4000-8000-0000000000f5'$$, '42501', null,
  'approver: mark posted -> REFUSED');

-- Approving what should not be approved
select throws_ok($$update public.invoices set status = 'approved', approver_id = '44444444-0000-4000-8000-0000000000a2', approved_at = now() where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: approve a flagged invoice by direct update -> REFUSED');
select throws_ok($$update public.invoices set status = 'needs_review' where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: flagged -> needs review (first step of a two-step approval) -> REFUSED');
select throws_ok($$update public.invoices set status = 'approved', approver_id = '44444444-0000-4000-8000-0000000000a2', approved_at = now() where id = '44444444-0000-4000-8000-0000000000f3'$$, '42501', null,
  'approver: approve an invoice the checks have not run on -> REFUSED');
select throws_ok($$update public.invoices set status = 'needs_review' where id = '44444444-0000-4000-8000-0000000000f4'$$, '42501', null,
  'approver: received -> needs review (skipping the checks) -> REFUSED');
select throws_ok($$update public.invoices set status = 'approved' where id = '44444444-0000-4000-8000-0000000000f4'$$, '42501', null,
  'approver: approve a received invoice -> REFUSED');
select throws_ok($$update public.invoices set status = 'rejected' where id = '44444444-0000-4000-8000-0000000000f6'$$, '42501', null,
  'approver: reject an approved invoice -> REFUSED');

-- Allowed human decisions, and what they cause
select throws_ok($$update public.invoices set status = 'approved', approver_id = '44444444-0000-4000-8000-0000000000a2', approved_at = now() where id = '44444444-0000-4000-8000-0000000000f8'$$, '42501', null,
  'approver: approve a checked ready invoice by direct update -> REFUSED (only approve_invoice)');
select lives_ok($$select public.approve_invoice('44444444-0000-4000-8000-0000000000f8', null, false)$$,
  'approver: approve a checked ready invoice through approve_invoice -> ALLOWED (a human decision, audited)');
-- Review Tier 1, finding 5: the figures the checks looked at are never edited directly (an edit was approvable
-- by its editor, with the checks not run again).
select throws_ok($$update public.invoices set gross = 9999 where id = '44444444-0000-4000-8000-0000000000f5'$$, '42501', null,
  'approver: edit the total of a ready invoice -> REFUSED');
select throws_ok($$update public.invoices set supplier_id = null where id = '44444444-0000-4000-8000-0000000000f5'$$, '42501', null,
  'approver: change the supplier of a ready invoice -> REFUSED');
select is((select status::text from public.invoices where id = '44444444-0000-4000-8000-0000000000f5'), 'ready',
  '...and the invoice is unchanged');
select lives_ok($$select public.reject_invoice('44444444-0000-4000-8000-0000000000f7', 'Duplicate of an earlier bill')$$,
  'approver: reject a flagged invoice through reject_invoice, with a comment -> ALLOWED');
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '44444444-0000-4000-8000-0000000000c1'$$), 1::bigint,
  'approver: recode a line -> ALLOWED (coding is a human choice; it does not change the status)');
select throws_ok($$update public.invoice_lines set net = 1 where id = '44444444-0000-4000-8000-0000000000c1'$$, '42501', null,
  'approver: change a line amount -> REFUSED');

-- Other tables the decision depends on
select throws_ok($$delete from public.invoices where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'approver: delete a flagged invoice (to re-upload it) -> REFUSED');
select throws_ok($$insert into public.supplier_bank_accounts (tenant_id, supplier_id, bank_encrypted, key_version, bank_hash, hash_key_version, display, source)
                   values ('44444444-0000-4000-8000-000000000001', (select id from public.suppliers where xero_contact_id = 'x-bypass'), 'c', 1, 'h', 1, 'd', 'manual')$$, '42501', null,
  'approver: add a bank account on file so changed details match -> REFUSED');
select throws_ok($$update public.supplier_bank_accounts set status = 'verified'$$, '42501', null,
  'approver: mark bank details verified directly -> REFUSED');
select throws_ok($$insert into public.invoice_bank_details (invoice_id, tenant_id, bank_encrypted, key_version, bank_hash, hash_key_version, display)
                   values ('44444444-0000-4000-8000-0000000000f2', '44444444-0000-4000-8000-000000000001', 'c', 1, 'h', 1, 'd')$$, '42501', null,
  'approver: replace an invoice''s bank details -> REFUSED');
select throws_ok($$insert into public.supplier_coding_history (tenant_id, supplier_id, nominal, uses) values ('44444444-0000-4000-8000-000000000001', (select id from public.suppliers where xero_contact_id = 'x-bypass'), '5010', 99)$$, '42501', null,
  'approver: fake coding history to raise coding confidence -> REFUSED');
select throws_ok($$insert into public.jobs (tenant_id, type, payload) values ('44444444-0000-4000-8000-000000000001', 'invoice.check', '{}')$$, '42501', null,
  'approver: queue a re-check job -> REFUSED');
select throws_ok($$insert into public.invoice_events (tenant_id, actor_type, event_type) values ('44444444-0000-4000-8000-000000000001', 'system', 'invoice.checked')$$, '42501', null,
  'approver: write a system audit event directly -> REFUSED');
select is(tests.rows_updated($$update public.tenant_settings set auto_ready_confidence = 0$$), 0::bigint,
  'approver: lower the ready threshold -> no effect (admins only)');

-- Functions
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f2', 'invoice.checked', '{"status":"ready"}')$$, '42501', null,
  'approver: log a fake "invoice.checked" event through log_event -> REFUSED');
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', null, 'system.override', '{}')$$, '42501', null,
  'approver: log a system.* event through log_event -> REFUSED');
select lives_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f2', 'invoice.coding_changed', '{"summary":"Coding changed"}')$$,
  'approver: log a coding change -> ALLOWED (recorded as a user event, with their id)');
-- Review Tier 1, finding 3: any type not on the allowed list is the system's, including ones added later.
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', null, 'module.entitlement_changed', '{"summary":"Accounts payable switched on by Clearpost."}')$$, '42501', 'that event type is written by the system',
  'approver: forge a module change -> REFUSED');
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f2', 'invoice.approval_cleared', '{}')$$, '42501', 'that event type is written by the system',
  'approver: forge a cleared approval -> REFUSED');
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f2', 'invoice.some_future_system_event', '{}')$$, '42501', 'that event type is written by the system',
  'approver: any event type not on the allowed list -> REFUSED');
select throws_ok($$select public.invoices_protect_decided()$$, null, null,
  'approver: call the guard trigger function directly -> REFUSED');
select throws_ok($$select * from public.ai_reserve_spend('44444444-0000-4000-8000-000000000001', 0, 1, 1)$$, '42501', null,
  'approver: call a server-only function -> REFUSED');

-- Another tenant
select is(tests.rows_updated($$update public.invoices set status = 'approved' where id = '44444444-0000-4000-8000-0000000000b1'$$), 0::bigint,
  'approver: approve another tenant''s invoice -> no rows (invisible)');

-- ================================================================== as an ADMIN
reset role;
select set_config('request.jwt.claims', '{"sub":"44444444-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select throws_ok($$insert into public.invoices (tenant_id, source, status) values ('44444444-0000-4000-8000-000000000001', 'upload', 'ready')$$, '42501', null,
  'admin: insert a new invoice as ready -> REFUSED');
select throws_ok($$update public.invoices set status = 'ready' where id = '44444444-0000-4000-8000-0000000000f8' and false or id = '44444444-0000-4000-8000-0000000000f3'$$, '42501', null,
  'admin: update needs review -> ready -> REFUSED');
select throws_ok($$update public.invoices set checks = '{}' where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'admin: overwrite the checks of a flagged invoice -> REFUSED');
select throws_ok($$update public.invoices set status = 'approved', approver_id = '44444444-0000-4000-8000-0000000000a1', approved_at = now() where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'admin: approve a flagged invoice by direct update -> REFUSED');
select throws_ok($$update public.invoices set status = 'needs_review' where id = '44444444-0000-4000-8000-0000000000f2'$$, '42501', null,
  'admin: flagged -> needs review -> REFUSED');
select throws_ok($$update public.invoices set coding_confidence = 99, coding_source = 'history' where id = '44444444-0000-4000-8000-0000000000f3'$$, '42501', null,
  'admin: raise coding confidence -> REFUSED');
select throws_ok($$select public.log_event('44444444-0000-4000-8000-000000000001', '44444444-0000-4000-8000-0000000000f2', 'invoice.checked', '{}')$$, '42501', null,
  'admin: log a fake "invoice.checked" event -> REFUSED');
-- Configuration admins are meant to control (they influence future decisions, through code, and are audited by design)
select is(tests.rows_updated($$update public.tenant_settings set auto_ready_confidence = 75 where tenant_id = '44444444-0000-4000-8000-000000000001'$$), 1::bigint,
  'admin: change the ready threshold -> ALLOWED (a tenant setting; AI coding can still never be ready)');
select throws_ok($$insert into public.coding_rules (tenant_id, supplier_id, nominal, source, created_by)
                  values ('44444444-0000-4000-8000-000000000001', (select id from public.suppliers where xero_contact_id = 'x-bypass'), '5010', 'manual', '44444444-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'admin: add a coding rule directly -> REFUSED (rules are the system''s and the operator''s; review Tier 1, finding 5)');

select * from finish();
rollback;
