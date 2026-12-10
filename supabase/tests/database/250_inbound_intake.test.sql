-- Migration 0039 (stage C, email intake): the intake address is admin-only, Gmail forwarding codes are seen
-- only by the owning tenant's admins, the attachment-hash table is server-only, and a dropped document cannot
-- be marked, unmarked or approved by a signed-in user. Each test name says who does what, and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('fafafafa-0000-4000-8000-0000000000a1', 'intake_admin@example.test'),
  ('fafafafa-0000-4000-8000-0000000000a2', 'intake_approver@example.test'),
  ('fafafafa-0000-4000-8000-0000000000a3', 'intake_viewer@example.test'),
  ('fafafafa-0000-4000-8000-0000000000c1', 'intake_holder@example.test'),
  ('fafafafa-0000-4000-8000-0000000000b1', 'intake_other_admin@example.test');
insert into public.tenants (id, name, slug, inbound_token) values
  ('fafafafa-0000-4000-8000-000000000001', 'Intake A', 'intake-a', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
  ('fafafafa-0000-4000-8000-000000000002', 'Intake B', 'intake-b', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('fafafafa-0000-4000-8000-0000000000a1', 'fafafafa-0000-4000-8000-000000000001', 'admin'),
  ('fafafafa-0000-4000-8000-0000000000a2', 'fafafafa-0000-4000-8000-000000000001', 'approver'),
  ('fafafafa-0000-4000-8000-0000000000a3', 'fafafafa-0000-4000-8000-000000000001', 'viewer'),
  ('fafafafa-0000-4000-8000-0000000000c1', 'fafafafa-0000-4000-8000-000000000001', 'budget_holder'),
  ('fafafafa-0000-4000-8000-0000000000b1', 'fafafafa-0000-4000-8000-000000000002', 'admin');
insert into public.inbound_messages (id, tenant_id, provider_message_id, status, from_address) values
  ('fafafafa-0000-4000-8000-0000000000e1', 'fafafafa-0000-4000-8000-000000000001', 'pm-gmail-1', 'forwarding_confirmation', 'forwarding-noreply@google.com'),
  ('fafafafa-0000-4000-8000-0000000000e2', 'fafafafa-0000-4000-8000-000000000001', 'pm-invoice-1', 'processed', 'accounts@supplier.example.test');
insert into public.inbound_forwarding_codes (tenant_id, inbound_message_id, code, for_address) values
  ('fafafafa-0000-4000-8000-000000000001', 'fafafafa-0000-4000-8000-0000000000e1', '123456789', 'intake.a@gmail.example.test');
-- An emailed invoice, ready for a decision, and a document the reading flow dropped as not an invoice.
insert into public.invoices (id, tenant_id, source, status, supplier_name_raw, invoice_number, nominal_suggested, checked_at, gross, checks) values
  ('fafafafa-0000-4000-8000-0000000000f1', 'fafafafa-0000-4000-8000-000000000001', 'email', 'ready', 'Intake Supplier', 'IN-1', '5000', now(), 120, '{"label":"5 of 5 passed"}');
insert into public.invoices (id, tenant_id, source, status, discarded_at, discard_reason) values
  ('fafafafa-0000-4000-8000-0000000000f2', 'fafafafa-0000-4000-8000-000000000001', 'email', 'rejected', now(), 'Not an invoice: this looks like a statement or other document.');
insert into public.inbound_attachments (tenant_id, sha256, inbound_message_id, invoice_id) values
  ('fafafafa-0000-4000-8000-000000000001', repeat('a', 64), 'fafafafa-0000-4000-8000-0000000000e2', 'fafafafa-0000-4000-8000-0000000000f1');

-- ================================================================== the schema
select has_table('public', 'inbound_attachments', 'inbound_attachments exists');
select has_table('public', 'inbound_forwarding_codes', 'inbound_forwarding_codes exists');
select ok((select relrowsecurity from pg_class where oid = 'public.inbound_attachments'::regclass), 'inbound_attachments has row level security');
select ok((select relrowsecurity from pg_class where oid = 'public.inbound_forwarding_codes'::regclass), 'inbound_forwarding_codes has row level security');
select throws_ok($$insert into public.inbound_attachments (tenant_id, sha256, inbound_message_id, invoice_id) values
  ('fafafafa-0000-4000-8000-000000000001', repeat('a', 64), 'fafafafa-0000-4000-8000-0000000000e2', gen_random_uuid())$$,
  '23505', null, 'the same file hash twice for one organisation -> REFUSED (one file, one invoice)');
select lives_ok($$with m as (insert into public.inbound_messages (tenant_id, provider_message_id, status) values ('fafafafa-0000-4000-8000-000000000002', 'pm-b-1', 'processed') returning id)
  insert into public.inbound_attachments (tenant_id, sha256, inbound_message_id, invoice_id)
  select 'fafafafa-0000-4000-8000-000000000002', repeat('a', 64), m.id, gen_random_uuid() from m$$,
  'the same file for a DIFFERENT organisation -> allowed (the hash is per organisation)');
select throws_ok($$insert into public.inbound_messages (tenant_id, provider_message_id, status) values ('fafafafa-0000-4000-8000-000000000001', 'pm-bad', 'whatever')$$,
  '23514', null, 'an unknown inbound status -> REFUSED');
select throws_ok($$update public.invoices set discarded_at = now() where id = 'fafafafa-0000-4000-8000-0000000000f1'$$,
  '23514', null, 'a dropped document is always closed (rejected): marking a ready invoice dropped -> REFUSED');

-- ================================================================== the intake address: admins only
set local role authenticated;
select tests.as_user('fafafafa-0000-4000-8000-0000000000a1');
select is(public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000001'), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'admin: reads their own intake address');
select throws_ok($$select public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000002')$$, '42501', null, 'admin: another organisation''s address -> REFUSED');
select throws_ok($$select inbound_token from public.tenants$$, '42501', null, 'admin: the token column directly -> REFUSED');
select is((select name from public.tenants where id = 'fafafafa-0000-4000-8000-000000000001'), 'Intake A', 'admin: still reads the organisation''s other columns');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000001')$$, '42501', null, 'admin without two-step verification: the address -> REFUSED');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a2');
select throws_ok($$select public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000001')$$, '42501', null, 'approver: the address -> REFUSED');
select throws_ok($$select inbound_token from public.tenants$$, '42501', null, 'approver: the token column directly -> REFUSED');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a3');
select throws_ok($$select public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000001')$$, '42501', null, 'viewer: the address -> REFUSED');
select tests.as_user('fafafafa-0000-4000-8000-0000000000c1');
select throws_ok($$select public.inbound_token_for_admin('fafafafa-0000-4000-8000-000000000001')$$, '42501', null, 'budget holder: the address -> REFUSED');
select throws_ok($$select * from public.tenants$$, '42501', null, 'budget holder: every column of tenants (select *) -> REFUSED');

-- ================================================================== Gmail forwarding codes: the owning tenant's admins only
select tests.as_user('fafafafa-0000-4000-8000-0000000000a1');
select results_eq($$select code, for_address from public.inbound_forwarding_codes$$, $$values ('123456789', 'intake.a@gmail.example.test')$$, 'admin: sees their organisation''s forwarding code');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a1', 'aal1');
select is((select count(*) from public.inbound_forwarding_codes), 0::bigint, 'admin without two-step verification: sees no codes');
select tests.as_user('fafafafa-0000-4000-8000-0000000000b1');
select is((select count(*) from public.inbound_forwarding_codes), 0::bigint, 'ANOTHER organisation''s admin: sees no codes');
select is((select count(*) from public.inbound_forwarding_codes where tenant_id = 'fafafafa-0000-4000-8000-000000000001'), 0::bigint, 'another organisation''s admin, asking by tenant id: still nothing');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a2');
select is((select count(*) from public.inbound_forwarding_codes), 0::bigint, 'approver: sees no codes');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a3');
select is((select count(*) from public.inbound_forwarding_codes), 0::bigint, 'viewer: sees no codes');
select tests.as_user('fafafafa-0000-4000-8000-0000000000c1');
select is((select count(*) from public.inbound_forwarding_codes), 0::bigint, 'budget holder: sees no codes');
select tests.as_user('fafafafa-0000-4000-8000-0000000000a1');
select throws_ok($$insert into public.inbound_forwarding_codes (tenant_id, inbound_message_id, code) values ('fafafafa-0000-4000-8000-000000000001', 'fafafafa-0000-4000-8000-0000000000e2', '999999')$$,
  '42501', null, 'admin: write a code -> REFUSED (only the server writes)');
select throws_ok($$delete from public.inbound_forwarding_codes$$, '42501', null, 'admin: delete codes -> REFUSED');

-- ================================================================== the attachment hashes: server only
select throws_ok($$select count(*) from public.inbound_attachments$$, '42501', null, 'admin: read the attachment hashes -> REFUSED');
select throws_ok($$insert into public.inbound_attachments (tenant_id, sha256, inbound_message_id, invoice_id) values ('fafafafa-0000-4000-8000-000000000001', repeat('b', 64), 'fafafafa-0000-4000-8000-0000000000e2', gen_random_uuid())$$,
  '42501', null, 'admin: claim a file hash -> REFUSED');
select throws_ok($$insert into public.inbound_messages (tenant_id, provider_message_id, status) values ('fafafafa-0000-4000-8000-000000000001', 'forged', 'processed')$$,
  '42501', null, 'admin: forge an inbound email record -> REFUSED');

-- ================================================================== dropped documents stay dropped
select throws_ok($$update public.invoices set discarded_at = null, discard_reason = null where id = 'fafafafa-0000-4000-8000-0000000000f2'$$,
  '42501', null, 'admin: un-drop a dropped document -> REFUSED');
select throws_ok($$update public.invoices set discard_reason = 'hidden on purpose' where id = 'fafafafa-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'admin: hide a real invoice by marking it dropped -> REFUSED');
select isnt(public.why_cannot_approve('fafafafa-0000-4000-8000-0000000000f2'), null, 'admin: a dropped document cannot be approved (it is closed)');
select throws_ok($$select public.approve_invoice('fafafafa-0000-4000-8000-0000000000f2')$$, null, null, 'admin: approve a dropped document -> REFUSED');
reset role;
select is((select status::text from public.invoices where id = 'fafafafa-0000-4000-8000-0000000000f2'), 'rejected', 'the dropped document is still closed afterwards');
select is((select count(*) from public.invoice_approvals where invoice_id = 'fafafafa-0000-4000-8000-0000000000f2'), 0::bigint, 'and nobody approved it');

select * from finish();
rollback;
