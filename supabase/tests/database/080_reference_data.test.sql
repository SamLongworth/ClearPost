-- suppliers, nominal_accounts, tax_rates, tracking_options: isolation, read-only, hidden bank columns.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('ffffffff-0000-4000-8000-0000000000a1', 'ref_a@example.test'),
  ('ffffffff-0000-4000-8000-0000000000b1', 'ref_b@example.test');
insert into public.tenants (id, name, slug) values
  ('ffffffff-0000-4000-8000-000000000001', 'Ref A', 'ref-a'),
  ('ffffffff-0000-4000-8000-000000000002', 'Ref B', 'ref-b');
insert into public.memberships (user_id, tenant_id, role) values
  ('ffffffff-0000-4000-8000-0000000000a1', 'ffffffff-0000-4000-8000-000000000001', 'admin'),
  ('ffffffff-0000-4000-8000-0000000000b1', 'ffffffff-0000-4000-8000-000000000002', 'admin');

insert into public.suppliers (id, tenant_id, xero_contact_id, name, bank_account_encrypted, bank_account_key_version, bank_account_hash) values
  ('ffffffff-0000-4000-8000-00000000005a', 'ffffffff-0000-4000-8000-000000000001', 'c-a', 'Supplier A', 'cipher', 1, 'hash'),
  ('ffffffff-0000-4000-8000-00000000005b', 'ffffffff-0000-4000-8000-000000000002', 'c-b', 'Supplier B', null, null, null);
insert into public.nominal_accounts (tenant_id, xero_account_id, code, name) values
  ('ffffffff-0000-4000-8000-000000000001', 'acc-a', '7300', 'Premises A'),
  ('ffffffff-0000-4000-8000-000000000002', 'acc-b', '7300', 'Premises B');
insert into public.tax_rates (tenant_id, tax_type, name, effective_rate) values
  ('ffffffff-0000-4000-8000-000000000001', 'INPUT2', '20% (VAT on Expenses)', 20),
  ('ffffffff-0000-4000-8000-000000000002', 'INPUT2', '20% (VAT on Expenses)', 20);
insert into public.tracking_options (tenant_id, xero_category_id, category_name, xero_option_id, option_name) values
  ('ffffffff-0000-4000-8000-000000000001', 'cat-a', 'Cost centre', 'opt-a', 'Facilities'),
  ('ffffffff-0000-4000-8000-000000000002', 'cat-b', 'Cost centre', 'opt-b', 'Facilities');

-- An invoice cannot point at another tenant's supplier.
select throws_ok(
  $$insert into public.invoices (tenant_id, source, supplier_id)
    values ('ffffffff-0000-4000-8000-000000000001', 'upload', 'ffffffff-0000-4000-8000-00000000005b')$$,
  '23503', null, 'invoice supplier must belong to the same tenant');

select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select is((select count(*) from public.suppliers), 1::bigint, 'A sees only own suppliers');
select is((select count(*) from public.nominal_accounts), 1::bigint, 'A sees only own nominal accounts');
select is((select count(*) from public.tax_rates), 1::bigint, 'A sees only own tax rates');
select is((select count(*) from public.tracking_options), 1::bigint, 'A sees only own tracking options');
select is((select count(*) from public.suppliers where tenant_id = 'ffffffff-0000-4000-8000-000000000002'), 0::bigint, 'A cannot read B suppliers');

select lives_ok($$select id, name, default_nominal from public.suppliers$$, 'A can read supplier display columns');
select throws_ok($$select bank_account_encrypted from public.suppliers$$, '42501', null, 'bank ciphertext is not readable');
select throws_ok($$select bank_account_hash from public.suppliers$$, '42501', null, 'bank hash is not readable');
select throws_ok($$select * from public.suppliers$$, '42501', null, 'select * on suppliers is refused (bank columns hidden)');

select throws_ok($$insert into public.suppliers (tenant_id, xero_contact_id, name) values ('ffffffff-0000-4000-8000-000000000001', 'x', 'x')$$,
  '42501', null, 'users cannot create suppliers');
select throws_ok($$update public.nominal_accounts set name = 'x'$$, '42501', null, 'users cannot change nominal accounts');
select throws_ok($$delete from public.tax_rates$$, '42501', null, 'users cannot delete tax rates');
select throws_ok($$update public.tracking_options set option_name = 'x'$$, '42501', null, 'users cannot change tracking options');

select * from finish();
rollback;
