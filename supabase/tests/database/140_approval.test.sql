-- Week 3, stage 1 (migration 0025): approval. Each test name says what is attempted and what happens.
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
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

-- ------------------------------------------------------------------ fixtures (as the server)
-- a1 admin, a2 approver, a3 approver, a4 viewer, a5 admin; b1 admin of another tenant.
insert into auth.users (id, email) values
  ('55555555-0000-4000-8000-0000000000a1', 'ap_admin@example.test'),
  ('55555555-0000-4000-8000-0000000000a2', 'ap_approver@example.test'),
  ('55555555-0000-4000-8000-0000000000a3', 'ap_approver2@example.test'),
  ('55555555-0000-4000-8000-0000000000a4', 'ap_viewer@example.test'),
  ('55555555-0000-4000-8000-0000000000a5', 'ap_admin2@example.test'),
  ('55555555-0000-4000-8000-0000000000b1', 'ap_other@example.test');
insert into public.tenants (id, name, slug) values
  ('55555555-0000-4000-8000-000000000001', 'Approval A', 'approval-a'),
  ('55555555-0000-4000-8000-000000000002', 'Approval B', 'approval-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('55555555-0000-4000-8000-0000000000a1', '55555555-0000-4000-8000-000000000001', 'admin'),
  ('55555555-0000-4000-8000-0000000000a2', '55555555-0000-4000-8000-000000000001', 'approver'),
  ('55555555-0000-4000-8000-0000000000a3', '55555555-0000-4000-8000-000000000001', 'approver'),
  ('55555555-0000-4000-8000-0000000000a4', '55555555-0000-4000-8000-000000000001', 'viewer'),
  ('55555555-0000-4000-8000-0000000000a5', '55555555-0000-4000-8000-000000000001', 'admin'),
  ('55555555-0000-4000-8000-0000000000b1', '55555555-0000-4000-8000-000000000002', 'admin');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('55555555-0000-4000-8000-0000000000e1', '55555555-0000-4000-8000-000000000001', 'x-approval', 'Approval Supplier Ltd');

-- Ready, checked invoices with a supplier and a code, in various situations.
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, nominal_suggested, gross, uploaded_by, coded_by, bank_verified_by, assigned_approver_id, held_at, held_by, hold_note) values
  ('55555555-0000-4000-8000-0000000000f1', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000f2', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, '55555555-0000-4000-8000-0000000000a2', null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000f3', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, '55555555-0000-4000-8000-0000000000a2', null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000f4', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, '55555555-0000-4000-8000-0000000000a2', null, null, null, null),
  ('55555555-0000-4000-8000-0000000000f5', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, '55555555-0000-4000-8000-0000000000a3', null, null, null),
  ('55555555-0000-4000-8000-0000000000f6', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, '55555555-0000-4000-8000-0000000000a3', null, null, null),
  ('55555555-0000-4000-8000-0000000000f7', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, null, now(), '55555555-0000-4000-8000-0000000000a1', 'Calling supplier'),
  ('55555555-0000-4000-8000-0000000000f8', '55555555-0000-4000-8000-000000000001', 'upload', 'needs_review', null, '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000f9', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), null, '5010', 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000fa', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', null, 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000fb', '55555555-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000fc', '55555555-0000-4000-8000-000000000001', 'upload', 'ready', now(), '55555555-0000-4000-8000-0000000000e1', '5010', 120, null, null, null, null, null, null, null),
  ('55555555-0000-4000-8000-0000000000b9', '55555555-0000-4000-8000-000000000002', 'upload', 'ready', now(), null, '5010', 120, null, null, null, null, null, null, null);
insert into public.invoice_lines (id, tenant_id, invoice_id, line_no, net, nominal) values
  ('55555555-0000-4000-8000-0000000000c1', '55555555-0000-4000-8000-000000000001', '55555555-0000-4000-8000-0000000000fb', 1, 100, '5010'),
  ('55555555-0000-4000-8000-0000000000c2', '55555555-0000-4000-8000-000000000001', '55555555-0000-4000-8000-0000000000f6', 1, 100, '5010');

select has_table('public', 'invoice_approvals', 'every decision is recorded in invoice_approvals');
select has_column('public', 'invoice_approvals', 'kind', 'approvals carry a kind (ap now, department in phase 2)');
select has_column('public', 'invoice_approvals', 'request_id', 'approvals can link a phase 2 approval request');

set local role authenticated;

-- ================================================================== two-step verification
select tests.as_user('55555555-0000-4000-8000-0000000000a2', 'aal1');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f1')$$, '42501', 'Two-step verification is required.',
  'approver without two-step verification: approve -> REFUSED');
select is((select count(*) from public.invoices), 0::bigint, 'approver without two-step verification: read invoices -> none visible');
select is((select count(*) from public.suppliers), 0::bigint, 'approver without two-step verification: read suppliers -> none visible');
select is((select count(*) from public.invoice_approvals), 0::bigint, 'approver without two-step verification: read approvals -> none visible');

-- ================================================================== who may approve
select tests.as_user('55555555-0000-4000-8000-0000000000a4');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f1')$$, '42501', 'You do not have permission to do this.',
  'viewer: approve -> REFUSED');
select is(public.why_cannot_approve('55555555-0000-4000-8000-0000000000f1'), 'Only admins and approvers can approve invoices.',
  'viewer: the button explains why');

select tests.as_user('55555555-0000-4000-8000-0000000000b1');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f1')$$, '42501', 'Invoice not found.',
  'admin of another tenant: approve -> REFUSED (not found)');

-- ================================================================== segregation of duties
select tests.as_user('55555555-0000-4000-8000-0000000000a2');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f2')$$, '42501', 'You uploaded this invoice, so someone else must approve it.',
  'uploader: approve -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f3')$$, '42501', 'You changed the coding of this invoice, so someone else must approve it.',
  'coder: approve -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f4')$$, '42501', 'You verified the bank details on this invoice, so someone else must approve it.',
  'bank verifier: approve -> REFUSED');
select is(public.why_cannot_approve('55555555-0000-4000-8000-0000000000f2'), 'You uploaded this invoice, so someone else must approve it.',
  'uploader: the button explains why');
select is((select count(*) from public.invoice_approvals where invoice_id in ('55555555-0000-4000-8000-0000000000f2', '55555555-0000-4000-8000-0000000000f3', '55555555-0000-4000-8000-0000000000f4')), 0::bigint,
  'a refused approval leaves no approval record (no non-counting approvals)');

-- Recording who coded: by changing the invoice's coding, or a line's.
select is(tests.rows_updated($$update public.invoices set nominal_suggested = '7400' where id = '55555555-0000-4000-8000-0000000000fb'$$), 1::bigint, 'approver a2 recodes an invoice');
select is((select coded_by from public.invoices where id = '55555555-0000-4000-8000-0000000000fb'), '55555555-0000-4000-8000-0000000000a2'::uuid, '...and is recorded as its coder');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000fb')$$, '42501', 'You changed the coding of this invoice, so someone else must approve it.',
  '...so cannot approve it');
select tests.as_user('55555555-0000-4000-8000-0000000000a3');
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '55555555-0000-4000-8000-0000000000c1'$$), 1::bigint, 'approver a3 recodes a line of the same invoice');
select is((select coded_by from public.invoices where id = '55555555-0000-4000-8000-0000000000fb'), '55555555-0000-4000-8000-0000000000a3'::uuid, '...and becomes its coder');
select throws_ok($$update public.invoices set coded_by = '55555555-0000-4000-8000-0000000000a1' where id = '55555555-0000-4000-8000-0000000000fb'$$, '42501', null,
  'a user cannot set who coded an invoice -> REFUSED');
select throws_ok($$update public.invoices set uploaded_by = null where id = '55555555-0000-4000-8000-0000000000f2'$$, '42501', null,
  'a user cannot clear who uploaded an invoice -> REFUSED');
select throws_ok($$update public.invoices set bank_verified_by = null where id = '55555555-0000-4000-8000-0000000000f4'$$, '42501', null,
  'a user cannot clear who verified the bank details -> REFUSED');
select lives_ok($$insert into public.invoices (id, tenant_id, source) values ('55555555-0000-4000-8000-0000000000d1', '55555555-0000-4000-8000-000000000001', 'upload')$$,
  'approver a3 uploads an invoice');
select is((select uploaded_by from public.invoices where id = '55555555-0000-4000-8000-0000000000d1'), '55555555-0000-4000-8000-0000000000a3'::uuid,
  '...and the database records them as the uploader');
select lives_ok($$insert into public.invoices (id, tenant_id, source, uploaded_by) values ('55555555-0000-4000-8000-0000000000d2', '55555555-0000-4000-8000-000000000001', 'upload', '55555555-0000-4000-8000-0000000000a1')$$,
  'approver a3 uploads naming someone else as the uploader');
select is((select uploaded_by from public.invoices where id = '55555555-0000-4000-8000-0000000000d2'), '55555555-0000-4000-8000-0000000000a3'::uuid,
  '...the name given is ignored and the real uploader is recorded');

-- ================================================================== assigned approver
select tests.as_user('55555555-0000-4000-8000-0000000000a2');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f5')$$, '42501', 'This invoice is assigned to another approver.',
  'approver who is not the assignee: approve -> REFUSED');
select tests.as_user('55555555-0000-4000-8000-0000000000a1');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f5')$$, '42501', 'This invoice is assigned to someone else. Add a comment to approve it as an admin override.',
  'admin override without a comment -> REFUSED');
select lives_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f5', 'Ana is away; approved per finance policy', false)$$,
  'admin override with a comment -> ALLOWED');
select ok((select override from public.invoice_approvals where invoice_id = '55555555-0000-4000-8000-0000000000f5'), '...recorded as an override');
select ok((select (detail->>'override')::boolean from public.invoice_events where invoice_id = '55555555-0000-4000-8000-0000000000f5' and event_type = 'invoice.approved'),
  '...and the audit event is marked as an override');
select tests.as_user('55555555-0000-4000-8000-0000000000a3');
select lives_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f6', null, true)$$, 'the assignee approves (and asks to post) -> ALLOWED');
select ok((select status = 'approved' and approver_id = '55555555-0000-4000-8000-0000000000a3' and approved_at is not null and post_requested_at is not null
           from public.invoices where id = '55555555-0000-4000-8000-0000000000f6'), '...the invoice is approved, named and timed, with posting requested');
select is((select count(*) from public.invoice_events where invoice_id = '55555555-0000-4000-8000-0000000000f6' and event_type in ('invoice.approved', 'invoice.post_requested')), 2::bigint,
  '...and both steps are in the audit trail');
select ok((select actor_id = '55555555-0000-4000-8000-0000000000a3' and actor_type = 'user' from public.invoice_events where invoice_id = '55555555-0000-4000-8000-0000000000f6' and event_type = 'invoice.approved'),
  '...recorded as the signed-in approver');

-- Assigning
select tests.as_user('55555555-0000-4000-8000-0000000000a1');
select throws_ok($$select public.assign_invoice('55555555-0000-4000-8000-0000000000f2', '55555555-0000-4000-8000-0000000000a2')$$, '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.',
  'assign to the uploader -> REFUSED');
select throws_ok($$select public.assign_invoice('55555555-0000-4000-8000-0000000000f1', '55555555-0000-4000-8000-0000000000a4')$$, '42501', 'Assign the invoice to an admin or approver in this organisation.',
  'assign to a viewer -> REFUSED');
select throws_ok($$select public.assign_invoice('55555555-0000-4000-8000-0000000000f1', '55555555-0000-4000-8000-0000000000b1')$$, '42501', 'Assign the invoice to an admin or approver in this organisation.',
  'assign to someone in another organisation -> REFUSED');
select lives_ok($$select public.assign_invoice('55555555-0000-4000-8000-0000000000f1', '55555555-0000-4000-8000-0000000000a3')$$, 'assign to an approver -> ALLOWED');
select ok((select assigned_approver_id = '55555555-0000-4000-8000-0000000000a3' and assigned_by = '55555555-0000-4000-8000-0000000000a1' from public.invoices where id = '55555555-0000-4000-8000-0000000000f1'),
  '...recording who assigned it');
select throws_ok($$update public.invoices set assigned_approver_id = '55555555-0000-4000-8000-0000000000a1' where id = '55555555-0000-4000-8000-0000000000f1'$$, '42501', null,
  'reassign by direct update -> REFUSED');

-- ================================================================== state rules
select tests.as_user('55555555-0000-4000-8000-0000000000a3');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f7')$$, '42501', 'This invoice is on hold. Release the hold first.',
  'approve an invoice on hold -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f8')$$, '42501', 'The checks have not run yet.',
  'approve before the checks have run -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f9')$$, '42501', 'The supplier is not linked to a Xero contact. Create the contact in Xero, then sync.',
  'approve with no Xero contact -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000fa')$$, '42501', 'Choose a nominal code before approving.',
  'approve with no nominal code -> REFUSED');
select throws_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000f6')$$, '42501', 'This invoice has already been approved.',
  'approve twice -> REFUSED');

-- Frozen once approved
select throws_ok($$update public.invoices set gross = 1 where id = '55555555-0000-4000-8000-0000000000f6'$$, '42501', 'this invoice can no longer be changed',
  'edit an approved invoice -> REFUSED');
select tests.as_user('55555555-0000-4000-8000-0000000000a1');
select lives_ok($$select public.approve_invoice('55555555-0000-4000-8000-0000000000fc', null, false)$$, 'admin approves another ready invoice');
select tests.as_user('55555555-0000-4000-8000-0000000000a2');
select throws_ok($$update public.invoice_lines set nominal = '7400' where id = '55555555-0000-4000-8000-0000000000c2'$$, '42501', null,
  'recode a line of an approved invoice -> REFUSED');
select throws_ok($$select public.reject_invoice('55555555-0000-4000-8000-0000000000f6', 'Changed my mind')$$, '42501', null,
  'reject an approved invoice -> REFUSED');

-- Comments and notes
select throws_ok($$select public.reject_invoice('55555555-0000-4000-8000-0000000000f1', '  ')$$, '22023', null, 'reject without a comment -> REFUSED');
select throws_ok($$select public.hold_invoice('55555555-0000-4000-8000-0000000000f1', '')$$, '22023', null, 'hold without a note -> REFUSED');
select lives_ok($$select public.hold_invoice('55555555-0000-4000-8000-0000000000f1', 'Waiting for a corrected invoice')$$, 'hold with a note -> ALLOWED');
select throws_ok($$select public.hold_invoice('55555555-0000-4000-8000-0000000000f1', 'again')$$, '42501', null, 'hold twice -> REFUSED');
select lives_ok($$select public.release_hold('55555555-0000-4000-8000-0000000000f1')$$, 'release the hold -> ALLOWED');
select throws_ok($$select public.send_back_to_review('55555555-0000-4000-8000-0000000000fb', 'x')$$, '42501', 'Only a ready invoice, or one whose posting failed, can be sent back to review.',
  'send back an invoice that is not ready -> REFUSED');

-- ================================================================== the audit and approval records cannot be forged
select throws_ok($$insert into public.invoice_approvals (tenant_id, invoice_id, approver_id, decision) values ('55555555-0000-4000-8000-000000000001', '55555555-0000-4000-8000-0000000000f1', '55555555-0000-4000-8000-0000000000a2', 'approved')$$,
  '42501', null, 'write an approval record directly -> REFUSED');
select throws_ok($$update public.invoice_approvals set override = false$$, '42501', null, 'change an approval record -> REFUSED');
select throws_ok($$select public.log_event('55555555-0000-4000-8000-000000000001', '55555555-0000-4000-8000-0000000000f1', 'invoice.approved', '{}')$$, '42501', null,
  'log a fake "invoice.approved" event -> REFUSED');
select throws_ok($$select public.decision_target('55555555-0000-4000-8000-0000000000f1', array['admin']::public.membership_role[])$$, '42501', null,
  'call an internal helper directly -> REFUSED');
select is((select count(*) from public.invoice_approvals where tenant_id = '55555555-0000-4000-8000-000000000001'), 3::bigint,
  'the approvals readable by the tenant are exactly the three real ones');

-- The assignee list: admins and approvers of this tenant only, and only with two-step verification
select is((select count(*) from public.tenant_approvers('55555555-0000-4000-8000-000000000001')), 4::bigint, 'the assignee list has the four admins and approvers, not the viewer');
select is((select count(*) from public.tenant_approvers('55555555-0000-4000-8000-000000000002')), 0::bigint, 'another tenant''s approvers are not listed');
select tests.as_user('55555555-0000-4000-8000-0000000000a2', 'aal1');
select is((select count(*) from public.tenant_approvers('55555555-0000-4000-8000-000000000001')), 0::bigint, 'without two-step verification the list is empty');

reset role;
select throws_ok($$update public.invoice_approvals set comment = 'edited'$$, '23001', null, 'even the server cannot edit an approval record');

select * from finish();
rollback;
