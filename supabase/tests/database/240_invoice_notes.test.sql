-- Migration 0037: every hold note and send-back comment is kept in full, append-only, readable like the
-- invoice itself. Each test name says who does what, and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'notes_admin@example.test'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'notes_viewer@example.test'),
  ('eeeeeeee-0000-4000-8000-0000000000c1', 'notes_holder@example.test'),
  ('eeeeeeee-0000-4000-8000-0000000000b1', 'notes_other@example.test');
insert into public.tenants (id, name, slug) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'Notes A', 'notes-a'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'Notes B', 'notes-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-000000000001', 'admin'),
  ('eeeeeeee-0000-4000-8000-0000000000a3', 'eeeeeeee-0000-4000-8000-000000000001', 'viewer'),
  ('eeeeeeee-0000-4000-8000-0000000000c1', 'eeeeeeee-0000-4000-8000-000000000001', 'budget_holder'),
  ('eeeeeeee-0000-4000-8000-0000000000b1', 'eeeeeeee-0000-4000-8000-000000000002', 'admin');
-- A checked, ready invoice the admin did not upload or code (so they may decide on it).
insert into public.invoices (id, tenant_id, source, status, supplier_name_raw, invoice_number, nominal_suggested, checked_at, supplier_id) values
  ('eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-000000000001', 'email', 'ready', 'Notes Supplier', 'NT-1', '5000', now(), null);
insert into public.departments (id, tenant_id, name) values ('eeeeeeee-0000-4000-8000-0000000000d1', 'eeeeeeee-0000-4000-8000-000000000001', 'Marketing');

set local role authenticated;
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000a1');

-- ================================================================== every note is kept
select lives_ok($$select public.hold_invoice('eeeeeeee-0000-4000-8000-0000000000f1', 'First hold: waiting for a credit note')$$, 'admin: hold with a note');
select lives_ok($$select public.release_hold('eeeeeeee-0000-4000-8000-0000000000f1')$$, 'admin: release the hold');
select lives_ok($$select public.hold_invoice('eeeeeeee-0000-4000-8000-0000000000f1', 'Second hold: price query')$$, 'admin: hold again with a different note');
select lives_ok($$select public.release_hold('eeeeeeee-0000-4000-8000-0000000000f1')$$, 'admin: release again');
select lives_ok($$select public.send_back_to_review('eeeeeeee-0000-4000-8000-0000000000f1', 'First send-back: check the VAT')$$, 'admin: send back with a comment');
reset role;
-- Ready again (as the checks would make it), then a second send-back with the SAME comment.
update public.invoices set status = 'ready', error = null where id = 'eeeeeeee-0000-4000-8000-0000000000f1';
set local role authenticated;
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000a1');
select lives_ok($$select public.send_back_to_review('eeeeeeee-0000-4000-8000-0000000000f1', 'First send-back: check the VAT')$$, 'admin: send back again, same words');

reset role;
select results_eq(
  $$select kind, body, author_id::text from public.invoice_notes where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1' order by id$$,
  $$values ('hold', 'First hold: waiting for a credit note', 'eeeeeeee-0000-4000-8000-0000000000a1'),
           ('hold', 'Second hold: price query', 'eeeeeeee-0000-4000-8000-0000000000a1'),
           ('send_back', 'First send-back: check the VAT', 'eeeeeeee-0000-4000-8000-0000000000a1'),
           ('send_back', 'First send-back: check the VAT', 'eeeeeeee-0000-4000-8000-0000000000a1')$$,
  'every hold note and send-back comment is kept, in full, with its author (repeats included)');

-- ================================================================== append-only
select throws_ok($$update public.invoice_notes set body = 'changed' where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1'$$,
  '23001', 'invoice notes cannot be changed', 'even the database owner: change a note -> REFUSED');
select throws_ok($$delete from public.invoice_notes where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1'$$,
  '23001', 'invoice notes cannot be changed', 'even the database owner: delete a note -> REFUSED');

set local role authenticated;
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000a1');
select throws_ok($$insert into public.invoice_notes (tenant_id, invoice_id, kind, body) values ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000f1', 'hold', 'forged')$$,
  '42501', null, 'admin: write a note directly -> REFUSED (only the trigger writes)');
select throws_ok($$update public.invoice_notes set body = 'x'$$, '42501', null, 'admin: change a note -> REFUSED');

-- ================================================================== readable like the invoice
select is((select count(*) from public.invoice_notes where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1'), 4::bigint, 'admin: reads all four notes');
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000a3');
select is((select count(*) from public.invoice_notes where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1'), 4::bigint, 'viewer: reads them too');
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000a3', 'aal1');
select is((select count(*) from public.invoice_notes), 0::bigint, 'viewer without two-step verification: reads nothing');
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000b1');
select is((select count(*) from public.invoice_notes where invoice_id = 'eeeeeeee-0000-4000-8000-0000000000f1'), 0::bigint, 'another organisation''s admin: reads nothing');
reset role;
insert into public.approval_requests (tenant_id, invoice_id, requested_by, assignee, department_id) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-0000000000f1', 'eeeeeeee-0000-4000-8000-0000000000a1', 'eeeeeeee-0000-4000-8000-0000000000c1', 'eeeeeeee-0000-4000-8000-0000000000d1');
set local role authenticated;
select tests.as_user('eeeeeeee-0000-4000-8000-0000000000c1');
select is((select count(*) from public.invoice_notes), 0::bigint, 'budget holder with a request for this invoice: reads nothing (staff only)');

select * from finish();
rollback;
