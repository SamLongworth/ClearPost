-- Week 3, stage 3b (migration 0028): acknowledging a Xero bank change, keeping earlier accounts, audit types.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

-- a1 admin, a2 approver, a4 viewer; b1 admin elsewhere. Synthetic values only.
insert into auth.users (id, email) values
  ('88888888-0000-4000-8000-0000000000a1', 'xb_admin@example.test'),
  ('88888888-0000-4000-8000-0000000000a2', 'xb_approver@example.test'),
  ('88888888-0000-4000-8000-0000000000a4', 'xb_viewer@example.test'),
  ('88888888-0000-4000-8000-0000000000b1', 'xb_other@example.test');
insert into public.tenants (id, name, slug) values
  ('88888888-0000-4000-8000-000000000001', 'XB A', 'xb-a'),
  ('88888888-0000-4000-8000-000000000002', 'XB B', 'xb-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('88888888-0000-4000-8000-0000000000a1', '88888888-0000-4000-8000-000000000001', 'admin'),
  ('88888888-0000-4000-8000-0000000000a2', '88888888-0000-4000-8000-000000000001', 'approver'),
  ('88888888-0000-4000-8000-0000000000a4', '88888888-0000-4000-8000-000000000001', 'viewer'),
  ('88888888-0000-4000-8000-0000000000b1', '88888888-0000-4000-8000-000000000002', 'admin');
insert into public.suppliers (id, tenant_id, xero_contact_id, name, xero_bank_seen_at) values
  ('88888888-0000-4000-8000-0000000000e1', '88888888-0000-4000-8000-000000000001', 'x-xb', 'XB Supplier Ltd', now() - interval '1 day');

-- f1 matches the new Xero details (changed, unacknowledged); f2 matches nothing changed; f3 approved;
-- f4 flagged (bank differs), for verification with "keep the earlier account".
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, nominal_suggested, gross, approved_at, checks) values
  ('88888888-0000-4000-8000-0000000000f1', '88888888-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), '88888888-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "warn", "label": "Bank details changed in Xero"}]}'),
  ('88888888-0000-4000-8000-0000000000f2', '88888888-0000-4000-8000-000000000001', 'upload', 'ready', now(), '88888888-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "pass"}]}'),
  ('88888888-0000-4000-8000-0000000000f3', '88888888-0000-4000-8000-000000000001', 'upload', 'approved', now(), '88888888-0000-4000-8000-0000000000e1', '5010', 120, now(),
   '{"results": [{"check": "bank", "result": "warn"}]}'),
  ('88888888-0000-4000-8000-0000000000f4', '88888888-0000-4000-8000-000000000001', 'upload', 'flagged', now(), '88888888-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "fail"}]}');
insert into public.invoice_bank_details (invoice_id, tenant_id, bank_encrypted, key_version, bank_hash, hash_key_version, display) values
  ('88888888-0000-4000-8000-0000000000f1', '88888888-0000-4000-8000-000000000001', 'synthetic', 1, 'h-new-xero', 1, 'Sort code 99-02-03, account ending 4444'),
  ('88888888-0000-4000-8000-0000000000f2', '88888888-0000-4000-8000-000000000001', 'synthetic', 1, 'h-unchanged', 1, 'Sort code 99-02-03, account ending 5555'),
  ('88888888-0000-4000-8000-0000000000f3', '88888888-0000-4000-8000-000000000001', 'synthetic', 1, 'h-new-xero', 1, 'Sort code 99-02-03, account ending 4444'),
  ('88888888-0000-4000-8000-0000000000f4', '88888888-0000-4000-8000-000000000001', 'synthetic', 1, 'h-second-account', 1, 'Sort code 99-02-03, account ending 6666');
insert into public.supplier_bank_accounts (tenant_id, supplier_id, bank_encrypted, key_version, bank_hash, hash_key_version, display, source, status, xero_changed_at) values
  ('88888888-0000-4000-8000-000000000001', '88888888-0000-4000-8000-0000000000e1', 'synthetic', 1, 'h-new-xero', 1, 'Sort code 99-02-03, account ending 4444', 'xero', 'unverified', now() - interval '1 hour'),
  ('88888888-0000-4000-8000-000000000001', '88888888-0000-4000-8000-0000000000e1', 'synthetic', 1, 'h-unchanged', 1, 'Sort code 99-02-03, account ending 5555', 'xero', 'superseded', null);

set local role authenticated;

-- ================================================================== acknowledging a change in Xero
select tests.as_user('88888888-0000-4000-8000-0000000000a2');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1')$$, '42501', 'Only an admin can acknowledge a change of bank details.',
  'approver: acknowledge a Xero bank change -> REFUSED');
select tests.as_user('88888888-0000-4000-8000-0000000000a4');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1')$$, '42501', 'You do not have permission to do this.',
  'viewer: acknowledge -> REFUSED');
select tests.as_user('88888888-0000-4000-8000-0000000000b1');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1')$$, '42501', 'Invoice not found.',
  'admin of another tenant: acknowledge -> REFUSED (not found)');
select tests.as_user('88888888-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1')$$, '42501', 'Two-step verification is required.',
  'admin without two-step verification: acknowledge -> REFUSED');
select tests.as_user('88888888-0000-4000-8000-0000000000a1');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f2')$$, '42501', 'There is no unacknowledged change of bank details in Xero for this invoice.',
  'admin: acknowledge on an invoice whose details did not change -> REFUSED');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f3')$$, '42501', 'Only an invoice awaiting approval can be used to acknowledge a change.',
  'admin: acknowledge on an approved invoice -> REFUSED');
select is(public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1'), 'acknowledged', 'admin: acknowledge the change -> ALLOWED');
select ok((select change_acknowledged_by = '88888888-0000-4000-8000-0000000000a1' and change_acknowledged_at is not null
           from public.supplier_bank_accounts where display = 'Sort code 99-02-03, account ending 4444'), '...the account records who acknowledged it and when');
select ok((select actor_id = '88888888-0000-4000-8000-0000000000a1' and detail->>'display' = 'Sort code 99-02-03, account ending 4444'
           from public.invoice_events where invoice_id = '88888888-0000-4000-8000-0000000000f1' and event_type = 'invoice.xero_bank_change_acknowledged'),
  '...and it is in the audit trail with the masked details');
select throws_ok($$select public.acknowledge_xero_bank_change('88888888-0000-4000-8000-0000000000f1')$$, '42501', 'There is no unacknowledged change of bank details in Xero for this invoice.',
  'admin: acknowledge the same change twice -> REFUSED');
select throws_ok($$update public.supplier_bank_accounts set change_acknowledged_at = null$$, '42501', null, 'admin: undo an acknowledgement directly -> REFUSED');
select throws_ok($$update public.suppliers set xero_bank_unreadable = false$$, '42501', null, 'admin: clear the "unreadable in Xero" marker directly -> REFUSED');
reset role;
select is((select count(*) from public.jobs where type = 'supplier.bank_recheck' and payload->>'supplierId' = '88888888-0000-4000-8000-0000000000e1'), 1::bigint,
  'the supplier''s open invoices are queued to be checked again');
set local role authenticated;

-- ================================================================== verifying, keeping the earlier account
select tests.as_user('88888888-0000-4000-8000-0000000000a1');
select is(public.verify_bank_details('88888888-0000-4000-8000-0000000000f4', 'phone_known_number', 'They use two accounts; confirmed by phone', true), 'needs_review',
  'admin: verify a second account, keeping the earlier one -> ALLOWED');
select ok((select keep_existing from public.bank_verifications where invoice_id = '88888888-0000-4000-8000-0000000000f4'), '...recorded as keeping the earlier account');
select ok((select (detail->>'keep_existing')::boolean and detail->>'summary' like '%Earlier account kept on file'
           from public.invoice_events where invoice_id = '88888888-0000-4000-8000-0000000000f4' and event_type = 'invoice.bank_verified'),
  '...and the audit trail says so');
reset role;
select throws_ok($$update public.bank_verifications set keep_existing = false where invoice_id = '88888888-0000-4000-8000-0000000000f4'$$, '42501', 'a recorded bank verification cannot be changed',
  'server: change "keep the earlier account" afterwards -> REFUSED');
set local role authenticated;

-- ================================================================== audit events cannot be forged
select tests.as_user('88888888-0000-4000-8000-0000000000a1');
select throws_ok($$select public.log_event('88888888-0000-4000-8000-000000000001', null, 'xero.bank_details_changed', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge xero.bank_details_changed -> REFUSED');
select throws_ok($$select public.log_event('88888888-0000-4000-8000-000000000001', '88888888-0000-4000-8000-0000000000f2', 'invoice.xero_bank_change_acknowledged', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.xero_bank_change_acknowledged -> REFUSED');
select throws_ok($$select public.log_event('88888888-0000-4000-8000-000000000001', '88888888-0000-4000-8000-0000000000f2', 'invoice.checks_rerun', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.checks_rerun -> REFUSED');

select * from finish();
rollback;
