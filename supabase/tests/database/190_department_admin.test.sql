-- Department approval, stage 4 (migration 0031): removing a budget holder, departments as labels only, and
-- segregation of duties for budget holders. Each test name says what is attempted and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
create function tests.visible_rows() returns bigint language plpgsql as $$
declare t text; n bigint; total bigint := 0;
begin
  for t in
    select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where ns.nspname = 'public' and c.relkind = 'r' and c.relname <> 'memberships'
      and has_any_column_privilege('authenticated', c.oid, 'SELECT')
  loop
    execute format('select count(*) from public.%I', t) into n;
    total := total + n;
  end loop;
  return total;
end;
$$;
grant execute on function tests.visible_rows() to authenticated;
create function tests.req(p_invoice uuid) returns uuid language sql security definer as $$
  select id from public.approval_requests where invoice_id = p_invoice order by created_at desc limit 1;
$$;
grant execute on function tests.req(uuid) to authenticated;

-- ------------------------------------------------------------------ fixtures (as the server)
-- a1 admin, a2 approver; c1, c2, c3 budget holders. Synthetic values only.
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'adm_admin@example.test', '{"full_name": "Ada Admin"}'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'adm_approver@example.test', '{"full_name": "Ann Approver"}'),
  ('aaaaaaaa-0000-4000-8000-0000000000c1', 'adm_holder1@example.test', '{"full_name": "Holly One"}'),
  ('aaaaaaaa-0000-4000-8000-0000000000c2', 'adm_holder2@example.test', '{"full_name": "Hal Two"}'),
  ('aaaaaaaa-0000-4000-8000-0000000000c3', 'adm_holder3@example.test', '{"full_name": "Hope Three"}');
insert into public.tenants (id, name, slug) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Admin A', 'admin-a');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001', 'approver'),
  ('aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-000000000001', 'budget_holder'),
  ('aaaaaaaa-0000-4000-8000-0000000000c2', 'aaaaaaaa-0000-4000-8000-000000000001', 'budget_holder'),
  ('aaaaaaaa-0000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-000000000001', 'budget_holder');
insert into public.departments (id, tenant_id, name) values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000001', 'Marketing'),
  ('aaaaaaaa-0000-4000-8000-0000000000d2', 'aaaaaaaa-0000-4000-8000-000000000001', 'Facilities');
insert into public.department_members (department_id, tenant_id, user_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1'),
  ('aaaaaaaa-0000-4000-8000-0000000000d2', 'aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c2'),
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c3');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-000000000001', 'x-adm', 'Brightwell Packaging Ltd');
-- g1, g2 go to c1 (removed later); g3 to c2 (labels); g4 uploaded by c3, g5 bank details verified by c3,
-- g6 coded by c3; g7 sent to c3, who is recorded as its uploader afterwards.
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, supplier_name_raw, invoice_number, net, vat, gross, nominal_suggested, file_path, uploaded_by, coded_by, bank_verified_by) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-1', 100, 20, 120, '5010', 'aaaaaaaa-0000-4000-8000-000000000001/g1', null, null, null),
  ('aaaaaaaa-0000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-2', 100, 20, 120, '5010', null, null, null, null),
  ('aaaaaaaa-0000-4000-8000-0000000000f3', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-3', 100, 20, 120, '5010', null, null, null, null),
  ('aaaaaaaa-0000-4000-8000-0000000000f4', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-4', 100, 20, 120, '5010', null, 'aaaaaaaa-0000-4000-8000-0000000000c3', null, null),
  ('aaaaaaaa-0000-4000-8000-0000000000f5', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-5', 100, 20, 120, '5010', null, null, null, 'aaaaaaaa-0000-4000-8000-0000000000c3'),
  ('aaaaaaaa-0000-4000-8000-0000000000f6', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-6', 100, 20, 120, '5010', null, null, 'aaaaaaaa-0000-4000-8000-0000000000c3', null),
  ('aaaaaaaa-0000-4000-8000-0000000000f7', 'aaaaaaaa-0000-4000-8000-000000000001', 'upload', 'ready', now(), 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Brightwell Packaging Ltd', 'G-7', 100, 20, 120, '5010', null, null, null, null);
-- (uploaded_by is forced to the inserting user for users; the server inserts here, so it keeps the value.)

set local role authenticated;
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a2');
select lives_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'please check')$$, 'send g1 to Holly');
select lives_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000d1')$$, 'send g2 to Holly');
select lives_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f3', 'aaaaaaaa-0000-4000-8000-0000000000c2', 'aaaaaaaa-0000-4000-8000-0000000000d2')$$, 'send g3 to Hal (Facilities)');

-- ================================================================== segregation of duties: never the uploader, coder or verifier
select throws_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f4', 'aaaaaaaa-0000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-0000000000d1')$$,
  '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.', 'send to the person who uploaded the invoice -> REFUSED');
select throws_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f5', 'aaaaaaaa-0000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-0000000000d1')$$,
  '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.', 'send to the person who verified its bank details -> REFUSED');
select throws_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f6', 'aaaaaaaa-0000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-0000000000d1')$$,
  '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.', 'send to the person who coded it -> REFUSED');
select lives_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f7', 'aaaaaaaa-0000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-0000000000d1')$$, 'send g7 to Hope');
reset role;
update public.invoices set uploaded_by = 'aaaaaaaa-0000-4000-8000-0000000000c3' where id = 'aaaaaaaa-0000-4000-8000-0000000000f7'; -- recorded later as its uploader
set local role authenticated;
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c3');
select throws_ok($$select public.department_approve(tests.req('aaaaaaaa-0000-4000-8000-0000000000f7'))$$, '42501', 'You uploaded, coded or verified this invoice, so someone else must approve it.',
  'a budget holder who is (now) the uploader: approve -> REFUSED, checked again at decision time');
select throws_ok($$select public.department_reject(tests.req('aaaaaaaa-0000-4000-8000-0000000000f7'), 'no')$$, '42501', 'You uploaded, coded or verified this invoice, so someone else must approve it.',
  '...and reject -> REFUSED');
select is((select (public.portal_invoice(tests.req('aaaaaaaa-0000-4000-8000-0000000000f7')))->'request'->>'blocker'), 'You uploaded, coded or verified this invoice, so someone else must approve it.',
  '...and the portal says why');

-- ================================================================== removing a budget holder
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c1');
select is((select count(*) from public.portal_requests()), 2::bigint, 'Holly, before removal: her two requests');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a2');
select throws_ok($$select public.remove_budget_holder('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1')$$, '42501', 'Only an admin can remove budget holders.', 'approver: remove a budget holder -> REFUSED');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.remove_budget_holder('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1')$$, '42501', 'Two-step verification is required.', 'admin without two-step verification: remove -> REFUSED');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a1');
select throws_ok($$select public.remove_budget_holder('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000a2')$$, '42501', 'That person is not a budget holder in this organisation.', 'admin: remove an approver this way -> REFUSED');
select is(public.remove_budget_holder('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c1'), 'removed', 'admin: remove Holly -> ALLOWED');
select is((select array_agg(state order by invoice_id) from public.approval_requests where assignee = 'aaaaaaaa-0000-4000-8000-0000000000c1'), array['cancelled', 'cancelled'],
  '...her pending requests are cancelled');
select ok((select bool_and(status = 'needs_review' and error = 'Approval request cancelled: Holly One was removed as a budget holder. Send it to someone else or approve it.')
           from public.invoices where id in ('aaaaaaaa-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000000f2')),
  '...their invoices are back with AP as needs review, with the reason');
select is((select count(*) from public.invoice_events where event_type = 'invoice.approval_request_cancelled' and invoice_id in ('aaaaaaaa-0000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000000f2')),
  2::bigint, '...each cancellation is audited');
select is((select count(*) from public.invoice_events where event_type = 'tenant.budget_holder_removed' and detail->>'summary' = 'Budget holder removed: Holly One'), 1::bigint, '...and so is the removal');
reset role;
select is((select count(*) from public.jobs where type = 'email.send' and payload->>'template' = 'approval_cancelled'
           and payload->>'requestId' in (select id::text from public.approval_requests where assignee = 'aaaaaaaa-0000-4000-8000-0000000000c1')), 2::bigint,
  '...and the cancellation emails are queued');
select is((select count(*) from public.memberships where user_id = 'aaaaaaaa-0000-4000-8000-0000000000c1'), 0::bigint, 'her membership is gone');
select is((select count(*) from public.department_members where user_id = 'aaaaaaaa-0000-4000-8000-0000000000c1'), 0::bigint, '...and her department');
select is((select state from public.approval_requests where invoice_id = 'aaaaaaaa-0000-4000-8000-0000000000f3'), 'pending', 'another budget holder''s request is untouched');
set local role authenticated;

-- Her session may still be valid for a few minutes: it reads nothing.
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c1');
select is((select count(*) from public.portal_requests()), 0::bigint, 'removed budget holder, same session: her requests -> none');
select throws_ok($$select public.portal_invoice(tests.req('aaaaaaaa-0000-4000-8000-0000000000f1'))$$, '42501', 'Request not found.', 'removed budget holder: open her old request -> REFUSED');
select throws_ok($$select public.portal_document_path(tests.req('aaaaaaaa-0000-4000-8000-0000000000f1'))$$, '42501', 'Request not found.', 'removed budget holder: open its document -> REFUSED');
select is(tests.visible_rows(), 0::bigint, 'removed budget holder: every table -> nothing');
select is((select count(*) from public.memberships), 0::bigint, 'removed budget holder: memberships -> none');
select is((select count(*) from public.tenants), 0::bigint, 'removed budget holder: the organisation -> not visible');
select is((select count(*) from public.tenant_member_names('aaaaaaaa-0000-4000-8000-000000000001')), 0::bigint, 'removed budget holder: member names -> none');
select throws_ok($$select public.department_approve(tests.req('aaaaaaaa-0000-4000-8000-0000000000f1'))$$, '42501', 'Request not found.', 'removed budget holder: approve -> REFUSED');

-- ================================================================== departments are labels only
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c2');
select ok((select count(*) = 1 and bool_and(department = 'Facilities') from public.portal_requests()), 'Hal: his one request, labelled Facilities');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a2');
select throws_ok($$select public.rename_department('aaaaaaaa-0000-4000-8000-0000000000d2', 'Estates')$$, '42501', 'Only an admin can rename departments.', 'approver: rename a department -> REFUSED');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a1');
select throws_ok($$select public.rename_department('aaaaaaaa-0000-4000-8000-0000000000d2', 'Marketing')$$, '42501', 'There is already a department with that name.', 'admin: rename to an existing name -> REFUSED');
select is(public.rename_department('aaaaaaaa-0000-4000-8000-0000000000d2', 'Estates'), 'renamed', 'admin: rename Facilities to Estates -> ALLOWED');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c2');
select ok((select count(*) = 1 and bool_and(department = 'Estates') from public.portal_requests()), '...Hal still sees exactly his request, now labelled Estates');
select ok((select public.can_view_invoice('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000f3')), '...and can still see that invoice');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c3');
select is((select count(*) from public.portal_requests() where invoice_number = 'G-3'), 0::bigint, '...while another budget holder still cannot');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a1');
select isnt(public.set_budget_holder_department('aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000c2', 'Operations'), null, 'admin: move Hal to a new department, Operations -> ALLOWED');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000c2');
select ok((select count(*) = 1 and bool_and(department = 'Estates') from public.portal_requests()), '...his existing request stays his, with the label it was sent under');
select tests.as_user('aaaaaaaa-0000-4000-8000-0000000000a2');
select throws_ok($$select public.request_department_approval('aaaaaaaa-0000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-0000000000c2', 'aaaaaaaa-0000-4000-8000-0000000000d2')$$,
  '42501', 'Choose one of that budget holder''s departments.', '...new requests use his new department');
select is((select count(*) from public.invoice_events where event_type in ('tenant.department_renamed', 'tenant.budget_holder_department_changed')), 2::bigint,
  'renaming and moving are audited');
-- The rule itself: can_view_invoice never mentions a department.
select ok((select pg_get_functiondef('public.can_view_invoice(uuid, uuid)'::regprocedure) not like '%department%'), 'can_view_invoice does not depend on departments');

select * from finish();
rollback;
