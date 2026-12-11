-- Migration 0052: restoring a dropped document. Admins with two-step verification only, within 30 days, while the
-- file is kept, for their own organisation with accounts payable; audited; the restore stamp is the system's.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;
grant execute on function tests.as_user(uuid, text) to authenticated;

insert into auth.users (id, email) values
  ('35000000-0000-4000-8000-0000000000a1', 'drop_admin@example.test'),
  ('35000000-0000-4000-8000-0000000000a2', 'drop_approver@example.test'),
  ('35000000-0000-4000-8000-0000000000b1', 'drop_other_admin@example.test');
insert into public.tenants (id, name, slug) values
  ('35000000-0000-4000-8000-000000000001', 'Drop A', 'drop-a'),
  ('35000000-0000-4000-8000-000000000002', 'Drop B', 'drop-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing;
insert into public.memberships (user_id, tenant_id, role) values
  ('35000000-0000-4000-8000-0000000000a1', '35000000-0000-4000-8000-000000000001', 'admin'),
  ('35000000-0000-4000-8000-0000000000a2', '35000000-0000-4000-8000-000000000001', 'approver'),
  ('35000000-0000-4000-8000-0000000000b1', '35000000-0000-4000-8000-000000000002', 'admin');
-- f1: dropped today, file kept. f2: dropped 31 days ago. f3: file already deleted. f4: not dropped.
insert into public.invoices (id, tenant_id, source, status, doc_type, discarded_at, discard_reason, file_path, file_deleted_at) values
  ('35000000-0000-4000-8000-0000000000f1', '35000000-0000-4000-8000-000000000001', 'email', 'rejected', 'statement', now(), 'Not an invoice', '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-0000000000f1', null),
  ('35000000-0000-4000-8000-0000000000f2', '35000000-0000-4000-8000-000000000001', 'email', 'rejected', 'other', now() - interval '31 days', 'Not an invoice', '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-0000000000f2', null),
  ('35000000-0000-4000-8000-0000000000f3', '35000000-0000-4000-8000-000000000001', 'email', 'rejected', 'other', now(), 'Not an invoice', null, now()),
  ('35000000-0000-4000-8000-0000000000f4', '35000000-0000-4000-8000-000000000001', 'upload', 'needs_review', 'invoice', null, null, '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-0000000000f4', null);

set local role authenticated;
select tests.as_user('35000000-0000-4000-8000-0000000000a2');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f1')$$, '42501', 'Only an admin can restore a dropped document.', 'approver: restore -> REFUSED');
select tests.as_user('35000000-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f1')$$, '42501', 'Only an admin can restore a dropped document.', 'admin without two-step verification -> REFUSED');
select tests.as_user('35000000-0000-4000-8000-0000000000b1');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f1')$$, '42501', 'Invoice not found.', 'another organisation''s admin -> "not found" (nothing revealed)');
select tests.as_user('35000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f2')$$, '22023', null, 'dropped more than 30 days ago -> REFUSED');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f3')$$, '22023', null, 'file already deleted -> REFUSED');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f4')$$, '22023', 'This document was not dropped.', 'not dropped -> REFUSED');
select throws_ok($$update public.invoices set restored_at = now() where id = '35000000-0000-4000-8000-0000000000f4'$$, '42501', null, 'a person cannot set the restore stamp directly');
select is(public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f1'), 'extracting', 'admin with two-step verification: restore within 30 days -> ALLOWED');
reset role;

select results_eq($$select status::text, discarded_at, restored_by from public.invoices where id = '35000000-0000-4000-8000-0000000000f1'$$,
  $$values ('extracting'::text, null::timestamptz, '35000000-0000-4000-8000-0000000000a1'::uuid)$$, 'it goes back to be read, no longer dropped, with who restored it');
select is((select count(*) from public.jobs where type = 'invoice.extract' and payload ->> 'invoiceId' = '35000000-0000-4000-8000-0000000000f1'), 1::bigint, 'a read is queued');
select results_eq($$select event_type, actor_type::text, actor_id from public.invoice_events where invoice_id = '35000000-0000-4000-8000-0000000000f1'$$,
  $$values ('invoice.restored'::text, 'user'::text, '35000000-0000-4000-8000-0000000000a1'::uuid)$$, 'the restore is in the audit trail, with who did it');

-- Without accounts payable: refused.
insert into public.invoices (id, tenant_id, source, status, doc_type, discarded_at, file_path) values
  ('35000000-0000-4000-8000-0000000000f5', '35000000-0000-4000-8000-000000000001', 'email', 'rejected', 'other', now(), '35000000-0000-4000-8000-000000000001/35000000-0000-4000-8000-0000000000f5');
select public.operator_set_entitlement('drop-a', 'ap', 'suspended', null, null, 'test', 'off');
set local role authenticated;
select tests.as_user('35000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.restore_dropped_invoice('35000000-0000-4000-8000-0000000000f5')$$, '42501', 'Accounts payable is not switched on for this organisation.', 'accounts payable suspended -> REFUSED');
reset role;

select * from finish();
rollback;
