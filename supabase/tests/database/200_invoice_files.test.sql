-- Security fix (migration 0033): an invoice's stored file can only ever be its own ("<tenant>/<invoice>").
-- Each test name says what is attempted and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

insert into auth.users (id, email) values
  ('bbbbbbbb-0000-4000-8000-0000000000a2', 'files_approver@example.test'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'files_other@example.test');
insert into public.tenants (id, name, slug) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'Files A', 'files-a'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'Files B', 'files-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('bbbbbbbb-0000-4000-8000-0000000000a2', 'bbbbbbbb-0000-4000-8000-000000000001', 'approver'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-000000000002', 'admin');
-- An invoice of tenant A with its own file, and one of tenant B (the target of the attack).
insert into public.invoices (id, tenant_id, source, status, file_path, file_sha256) values
  ('bbbbbbbb-0000-4000-8000-0000000000f1', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload', 'needs_review', 'bbbbbbbb-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-0000000000f1', repeat('a', 64)),
  ('bbbbbbbb-0000-4000-8000-0000000000f9', 'bbbbbbbb-0000-4000-8000-000000000002', 'upload', 'needs_review', 'bbbbbbbb-0000-4000-8000-000000000002/bbbbbbbb-0000-4000-8000-0000000000f9', repeat('b', 64));

set local role authenticated;
select tests.as_user('bbbbbbbb-0000-4000-8000-0000000000a2');

-- ================================================================== the attack, and its variants
select throws_ok($$update public.invoices set file_path = 'bbbbbbbb-0000-4000-8000-000000000002/bbbbbbbb-0000-4000-8000-0000000000f9' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'approver: point an invoice at another tenant''s file -> REFUSED');
select throws_ok($$update public.invoices set file_path = null where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'approver: clear an invoice''s file -> REFUSED');
select throws_ok($$update public.invoices set file_sha256 = repeat('c', 64) where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'approver: change the file''s fingerprint -> REFUSED');
select throws_ok($$update public.invoices set source = 'email' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$,
  '42501', 'an invoice''s stored file and how it arrived cannot be changed', 'approver: change how the invoice arrived -> REFUSED');
select throws_ok($$insert into public.invoices (id, tenant_id, source, file_path) values ('bbbbbbbb-0000-4000-8000-0000000000f2', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload', 'bbbbbbbb-0000-4000-8000-000000000002/bbbbbbbb-0000-4000-8000-0000000000f9')$$,
  '42501', 'an invoice''s file is stored at its own path, chosen by the server', 'approver: create an invoice pointing at another tenant''s file -> REFUSED');
select throws_ok($$insert into public.invoices (id, tenant_id, source, file_path) values ('bbbbbbbb-0000-4000-8000-0000000000f3', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload', 'bbbbbbbb-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-0000000000f1')$$,
  '42501', 'an invoice''s file is stored at its own path, chosen by the server', 'approver: create an invoice pointing at another invoice''s file in the same tenant -> REFUSED');

-- ================================================================== what the app does still works
select lives_ok($$insert into public.invoices (id, tenant_id, source, file_path) values ('bbbbbbbb-0000-4000-8000-0000000000f4', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload', 'bbbbbbbb-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-0000000000f4')$$,
  'approver: upload an invoice at its own path -> ALLOWED');
select lives_ok($$insert into public.invoices (id, tenant_id, source) values ('bbbbbbbb-0000-4000-8000-0000000000f5', 'bbbbbbbb-0000-4000-8000-000000000001', 'upload')$$,
  'approver: create an invoice with no file yet -> ALLOWED');
select lives_ok($$update public.invoices set nominal_suggested = '5010' where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'$$, 'approver: recode an invoice -> ALLOWED');
select is((select file_path from public.invoices where id = 'bbbbbbbb-0000-4000-8000-0000000000f1'), 'bbbbbbbb-0000-4000-8000-000000000001/bbbbbbbb-0000-4000-8000-0000000000f1',
  '...and its file is unchanged');

-- The server (service role) may still manage files, for example the retention job.
reset role;
select lives_ok($$update public.invoices set file_path = null where id = 'bbbbbbbb-0000-4000-8000-0000000000f4'$$, 'server: clear a file (retention) -> ALLOWED');

select * from finish();
rollback;
