-- Week 3, stage 3 (migration 0027): bank verification. Each test name says what is attempted and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

-- ------------------------------------------------------------------ fixtures (as the server)
-- a1 admin, a5 admin, a2 approver, a4 viewer; b1 admin of another tenant.
insert into auth.users (id, email) values
  ('77777777-0000-4000-8000-0000000000a1', 'bank_admin@example.test'),
  ('77777777-0000-4000-8000-0000000000a5', 'bank_admin2@example.test'),
  ('77777777-0000-4000-8000-0000000000a2', 'bank_approver@example.test'),
  ('77777777-0000-4000-8000-0000000000a4', 'bank_viewer@example.test'),
  ('77777777-0000-4000-8000-0000000000b1', 'bank_other@example.test');
insert into public.tenants (id, name, slug) values
  ('77777777-0000-4000-8000-000000000001', 'Bank A', 'bank-a'),
  ('77777777-0000-4000-8000-000000000002', 'Bank B', 'bank-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('77777777-0000-4000-8000-0000000000a1', '77777777-0000-4000-8000-000000000001', 'admin'),
  ('77777777-0000-4000-8000-0000000000a5', '77777777-0000-4000-8000-000000000001', 'admin'),
  ('77777777-0000-4000-8000-0000000000a2', '77777777-0000-4000-8000-000000000001', 'approver'),
  ('77777777-0000-4000-8000-0000000000a4', '77777777-0000-4000-8000-000000000001', 'viewer'),
  ('77777777-0000-4000-8000-0000000000b1', '77777777-0000-4000-8000-000000000002', 'admin');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('77777777-0000-4000-8000-0000000000e1', '77777777-0000-4000-8000-000000000001', 'x-bank', 'Bank Supplier Ltd');

-- f1 flagged (bank differs); f2 ready (bank matched); f3 no bank details; f4 approved; f5 not yet checked;
-- f6 no supplier; f7 bank warned (new details).
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, nominal_suggested, gross, approved_at, checks) values
  ('77777777-0000-4000-8000-0000000000f1', '77777777-0000-4000-8000-000000000001', 'upload', 'flagged', now(), '77777777-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "fail", "label": "Bank details differ"}], "label": "Bank details differ"}'),
  ('77777777-0000-4000-8000-0000000000f2', '77777777-0000-4000-8000-000000000001', 'upload', 'ready', now(), '77777777-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "pass", "label": "Bank details match"}]}'),
  ('77777777-0000-4000-8000-0000000000f3', '77777777-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), '77777777-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "warn", "label": "Check bank details"}]}'),
  ('77777777-0000-4000-8000-0000000000f4', '77777777-0000-4000-8000-000000000001', 'upload', 'approved', now(), '77777777-0000-4000-8000-0000000000e1', '5010', 120, now(),
   '{"results": [{"check": "bank", "result": "fail"}]}'),
  ('77777777-0000-4000-8000-0000000000f5', '77777777-0000-4000-8000-000000000001', 'upload', 'needs_review', null, '77777777-0000-4000-8000-0000000000e1', '5010', 120, null, '{}'),
  ('77777777-0000-4000-8000-0000000000f6', '77777777-0000-4000-8000-000000000001', 'upload', 'flagged', now(), null, '5010', 120, null,
   '{"results": [{"check": "bank", "result": "fail"}]}'),
  ('77777777-0000-4000-8000-0000000000f7', '77777777-0000-4000-8000-000000000001', 'upload', 'needs_review', now(), '77777777-0000-4000-8000-0000000000e1', '5010', 120, null,
   '{"results": [{"check": "bank", "result": "warn", "label": "New bank details"}]}');
insert into public.invoice_bank_details (invoice_id, tenant_id, bank_encrypted, key_version, bank_hash, hash_key_version, display)
select id, '77777777-0000-4000-8000-000000000001', 'test-ciphertext', 1, 'hash-' || right(id::text, 2), 1, 'Sort code 99-01-23, account ending 1234'
from public.invoices where id in ('77777777-0000-4000-8000-0000000000f1', '77777777-0000-4000-8000-0000000000f2', '77777777-0000-4000-8000-0000000000f4',
                                  '77777777-0000-4000-8000-0000000000f5', '77777777-0000-4000-8000-0000000000f6', '77777777-0000-4000-8000-0000000000f7');

select has_table('public', 'bank_verifications', 'bank verifications are recorded in bank_verifications');

set local role authenticated;

-- ================================================================== who may verify
select tests.as_user('77777777-0000-4000-8000-0000000000a2');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Called them')$$, '42501', 'Only an admin can verify bank details.',
  'approver: verify bank details -> REFUSED');
select tests.as_user('77777777-0000-4000-8000-0000000000a4');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Called them')$$, '42501', 'You do not have permission to do this.',
  'viewer: verify bank details -> REFUSED');
select tests.as_user('77777777-0000-4000-8000-0000000000b1');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Called them')$$, '42501', 'Invoice not found.',
  'admin of another tenant: verify bank details -> REFUSED (not found)');
select tests.as_user('77777777-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Called them')$$, '42501', 'Two-step verification is required.',
  'admin without two-step verification: verify bank details -> REFUSED');

-- ================================================================== what must be given, and when
select tests.as_user('77777777-0000-4000-8000-0000000000a1');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'email', 'Called them')$$, '22023', 'Choose how you confirmed the bank details.',
  'admin: verify with an unknown method -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', '   ')$$, '22023', 'Add a note saying how you confirmed the bank details.',
  'admin: verify without a note -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', repeat('x', 1001))$$, '22001', 'The note is too long (1,000 characters at most).',
  'admin: verify with an over-long note -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f2', 'phone_known_number', 'Called them')$$, '42501', 'The bank check did not raise anything to verify.',
  'admin: verify an invoice whose bank check passed -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f3', 'phone_known_number', 'Called them')$$, '42501', 'This invoice has no readable bank details to verify.',
  'admin: verify an invoice without readable bank details -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f4', 'phone_known_number', 'Called them')$$, '42501', 'Bank details can only be verified on an invoice awaiting approval.',
  'admin: verify an approved invoice -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f5', 'phone_known_number', 'Called them')$$, '42501', 'The checks have not run yet.',
  'admin: verify before the checks have run -> REFUSED');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f6', 'phone_known_number', 'Called them')$$, '42501', 'The invoice is not linked to a supplier, so there is no supplier record to verify against.',
  'admin: verify an invoice with no supplier -> REFUSED');
select is((select count(*) from public.bank_verifications), 0::bigint, 'refused verifications leave no record');

-- ================================================================== verifying
select is(public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Called Jo on the number from our 2025 contract'), 'needs_review',
  'admin: verify the differing bank details of a flagged invoice -> ALLOWED');
select ok((select bank_verified_by = '77777777-0000-4000-8000-0000000000a1' and status = 'needs_review' and checked_at is null
           from public.invoices where id = '77777777-0000-4000-8000-0000000000f1'),
  '...the verifier is recorded, and the invoice goes back to needs review with its checks cleared');
select is(public.why_cannot_approve('77777777-0000-4000-8000-0000000000f1'), 'The checks have not run yet.', '...so nobody can approve it until the checks run again');
select ok((select state = 'pending' and method = 'phone_known_number' and verified_by = '77777777-0000-4000-8000-0000000000a1' and display = 'Sort code 99-01-23, account ending 1234'
           from public.bank_verifications where invoice_id = '77777777-0000-4000-8000-0000000000f1'),
  '...the verification is recorded: who, how, the masked details, pending');
select ok((select actor_id = '77777777-0000-4000-8000-0000000000a1' and detail->>'method' = 'phone_known_number' and (detail->>'note')::boolean
                  and detail->>'display' = 'Sort code 99-01-23, account ending 1234' and detail->>'summary' like 'Bank details verified (phone call to a number already held)%'
           from public.invoice_events where invoice_id = '77777777-0000-4000-8000-0000000000f1' and event_type = 'invoice.bank_verified'),
  '...and it is in the audit trail, with the masked details and "note given", not the note itself');
select throws_ok($$select public.verify_bank_details('77777777-0000-4000-8000-0000000000f1', 'phone_known_number', 'Again')$$, '42501', 'A bank verification for this invoice is already being applied.',
  'admin: verify again while the first is being applied -> REFUSED');
select is(public.verify_bank_details('77777777-0000-4000-8000-0000000000f7', 'in_person', 'Met their finance lead'), 'needs_review',
  'admin: verify new bank details that only warned -> ALLOWED');

reset role;
select is((select count(*) from public.jobs where type = 'invoice.bank_verify' and payload->>'invoiceId' = '77777777-0000-4000-8000-0000000000f1'), 1::bigint,
  'the job that re-seals the details and re-runs the checks is queued once');
-- The checks run again (as the server) and pass against the verified account.
update public.invoices set status = 'ready', checked_at = now(), error = null where id = '77777777-0000-4000-8000-0000000000f1';
set local role authenticated;

-- ================================================================== the verifier cannot approve, others can
select tests.as_user('77777777-0000-4000-8000-0000000000a1');
select is(public.why_cannot_approve('77777777-0000-4000-8000-0000000000f1'), 'You verified the bank details on this invoice, so someone else must approve it.',
  'the verifier: the approve button explains why not');
select throws_ok($$select public.approve_invoice('77777777-0000-4000-8000-0000000000f1')$$, '42501', 'You verified the bank details on this invoice, so someone else must approve it.',
  'the verifier: approve -> REFUSED');
select throws_ok($$select public.assign_invoice('77777777-0000-4000-8000-0000000000f1', '77777777-0000-4000-8000-0000000000a1')$$, '42501', 'That person uploaded, coded or verified this invoice, so they cannot approve it.',
  'assign the invoice to its verifier -> REFUSED');
select tests.as_user('77777777-0000-4000-8000-0000000000a5');
select is(public.why_cannot_approve('77777777-0000-4000-8000-0000000000f1'), null, 'another admin may approve it');

-- ================================================================== who sees what, and nobody writes directly
select tests.as_user('77777777-0000-4000-8000-0000000000a4');
select is((select note from public.bank_verifications where invoice_id = '77777777-0000-4000-8000-0000000000f1'), 'Called Jo on the number from our 2025 contract',
  'viewer: read the verification and its note -> visible');
select throws_ok($$select bank_hash from public.bank_verifications$$, '42501', null, 'viewer: read the bank hash -> REFUSED');
select tests.as_user('77777777-0000-4000-8000-0000000000a1');
select throws_ok($$select bank_hash from public.bank_verifications$$, '42501', null, 'admin: read the bank hash -> REFUSED');
select throws_ok($$insert into public.bank_verifications (tenant_id, invoice_id, supplier_id, verified_by, method, note, display, bank_hash, hash_key_version)
                   values ('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', '77777777-0000-4000-8000-0000000000e1',
                           '77777777-0000-4000-8000-0000000000a5', 'other', 'forged', 'x', 'x', 1)$$, '42501', null,
  'admin: record a verification directly (naming someone else) -> REFUSED');
select throws_ok($$update public.bank_verifications set state = 'applied'$$, '42501', null, 'admin: mark a verification applied directly -> REFUSED');
select throws_ok($$delete from public.bank_verifications$$, '42501', null, 'admin: delete verifications -> REFUSED');
select throws_ok($$update public.invoices set bank_verified_by = '77777777-0000-4000-8000-0000000000a5' where id = '77777777-0000-4000-8000-0000000000f7'$$, '42501', null,
  'admin: set who verified an invoice directly -> REFUSED');
select tests.as_user('77777777-0000-4000-8000-0000000000b1');
select is((select count(*) from public.bank_verifications), 0::bigint, 'admin of another tenant: read verifications -> none visible');
select tests.as_user('77777777-0000-4000-8000-0000000000a1', 'aal1');
select is((select count(*) from public.bank_verifications), 0::bigint, 'admin without two-step verification: read verifications -> none visible');

-- ================================================================== audit events cannot be forged
select tests.as_user('77777777-0000-4000-8000-0000000000a1');
select throws_ok($$select public.log_event('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', 'invoice.bank_verified', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.bank_verified -> REFUSED');
select throws_ok($$select public.log_event('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', 'invoice.bank_account_verified', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.bank_account_verified -> REFUSED');
select throws_ok($$select public.log_event('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', 'invoice.bank_verification_failed', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.bank_verification_failed -> REFUSED');
select throws_ok($$select public.log_event('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', 'invoice.xero_draft_created', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.xero_draft_created (stage 2 gap) -> REFUSED');
select throws_ok($$select public.log_event('77777777-0000-4000-8000-000000000001', '77777777-0000-4000-8000-0000000000f3', 'invoice.xero_draft_adopted', '{"summary": "x"}')$$,
  '42501', 'that event type is written by the system', 'admin: forge invoice.xero_draft_adopted (stage 2 gap) -> REFUSED');

-- ================================================================== even the server cannot rewrite a verification
reset role;
select throws_ok($$update public.bank_verifications set note = 'changed' where invoice_id = '77777777-0000-4000-8000-0000000000f1'$$, '42501', 'a recorded bank verification cannot be changed',
  'server: change a recorded note -> REFUSED');
select throws_ok($$update public.bank_verifications set verified_by = '77777777-0000-4000-8000-0000000000a5' where invoice_id = '77777777-0000-4000-8000-0000000000f1'$$, '42501', 'a recorded bank verification cannot be changed',
  'server: change who verified -> REFUSED');
select lives_ok($$update public.bank_verifications set state = 'applied', applied_at = now() where invoice_id = '77777777-0000-4000-8000-0000000000f1'$$,
  'server: mark a pending verification applied -> ALLOWED');
select throws_ok($$update public.bank_verifications set state = 'failed' where invoice_id = '77777777-0000-4000-8000-0000000000f1'$$, '42501', 'a finished bank verification cannot change state',
  'server: change a finished verification -> REFUSED');
select throws_ok($$delete from public.bank_verifications where invoice_id = '77777777-0000-4000-8000-0000000000f1'$$, '42501', 'bank_verifications is append-only (DELETE not permitted)',
  'server: delete a verification -> REFUSED');

select * from finish();
rollback;
