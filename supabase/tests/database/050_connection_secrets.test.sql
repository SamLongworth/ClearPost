begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'sec_admin@example.test');
insert into public.tenants (id, name, slug) values
  ('dddddddd-0000-4000-8000-000000000001', 'Secrets A', 'sec-a');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('dddddddd-0000-4000-8000-0000000000a1', 'dddddddd-0000-4000-8000-000000000001', 'admin');
insert into public.connections (id, tenant_id, provider) values
  ('dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-000000000001', 'xero');
insert into public.connection_secrets (connection_id, tenant_id, encrypted_tokens, key_version) values
  ('dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-000000000001', 'ciphertext-placeholder', 1);

-- Even the tenant's own admin cannot touch the secrets table.
select set_config('request.jwt.claims', '{"sub":"dddddddd-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select throws_ok($$select * from public.connection_secrets$$, '42501', null, 'authenticated cannot select connection_secrets');
select throws_ok($$select encrypted_tokens from public.connection_secrets$$, '42501', null, 'authenticated cannot select the token column');
select throws_ok(
  $$insert into public.connection_secrets (connection_id, tenant_id, encrypted_tokens)
    values ('dddddddd-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-000000000001', 'x')$$,
  '42501', null, 'authenticated cannot insert connection_secrets');
select throws_ok($$update public.connection_secrets set encrypted_tokens = 'x'$$, '42501', null, 'authenticated cannot update connection_secrets');
select throws_ok($$delete from public.connection_secrets$$, '42501', null, 'authenticated cannot delete connection_secrets');

reset role;
set local role anon;
select throws_ok($$select * from public.connection_secrets$$, '42501', null, 'anon cannot select connection_secrets');

-- Server code (service role) can.
reset role;
set local role service_role;
select is((select count(*) from public.connection_secrets where connection_id = 'dddddddd-0000-4000-8000-0000000000c1'), 1::bigint, 'service_role can read connection_secrets');

select * from finish();
rollback;
