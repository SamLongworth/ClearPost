-- Migration 0045: only an admin with two-step verification can replace their organisation's intake address.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

insert into auth.users (id, email) values
  ('bcbcbcbc-0000-4000-8000-0000000000a1', 'rotate_admin@example.test'),
  ('bcbcbcbc-0000-4000-8000-0000000000a2', 'rotate_approver@example.test'),
  ('bcbcbcbc-0000-4000-8000-0000000000b1', 'rotate_other@example.test');
insert into public.tenants (id, name, slug, inbound_token) values
  ('bcbcbcbc-0000-4000-8000-000000000001', 'Rotate A', 'rotate-a', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1'),
  ('bcbcbcbc-0000-4000-8000-000000000002', 'Rotate B', 'rotate-b', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('bcbcbcbc-0000-4000-8000-0000000000a1', 'bcbcbcbc-0000-4000-8000-000000000001', 'admin'),
  ('bcbcbcbc-0000-4000-8000-0000000000a2', 'bcbcbcbc-0000-4000-8000-000000000001', 'approver'),
  ('bcbcbcbc-0000-4000-8000-0000000000b1', 'bcbcbcbc-0000-4000-8000-000000000002', 'admin');

set local role authenticated;
select tests.as_user('bcbcbcbc-0000-4000-8000-0000000000a2');
select throws_ok($$select public.rotate_inbound_token('bcbcbcbc-0000-4000-8000-000000000001')$$, '42501', null, 'approver: replace the address -> REFUSED');
select tests.as_user('bcbcbcbc-0000-4000-8000-0000000000a1', 'aal1');
select throws_ok($$select public.rotate_inbound_token('bcbcbcbc-0000-4000-8000-000000000001')$$, '42501', null, 'admin without two-step verification -> REFUSED');
select tests.as_user('bcbcbcbc-0000-4000-8000-0000000000b1');
select throws_ok($$select public.rotate_inbound_token('bcbcbcbc-0000-4000-8000-000000000001')$$, '42501', null, 'another organisation''s admin -> REFUSED');
select tests.as_user('bcbcbcbc-0000-4000-8000-0000000000a1');
select ok(public.rotate_inbound_token('bcbcbcbc-0000-4000-8000-000000000001') ~ '^[0-9a-f]{32}$', 'admin: gets a new 32-character address');
reset role;
select isnt((select inbound_token from public.tenants where id = 'bcbcbcbc-0000-4000-8000-000000000001'), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', 'the old address is gone');
select is((select inbound_token from public.tenants where id = 'bcbcbcbc-0000-4000-8000-000000000002'), 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2', 'another organisation''s address is untouched');
select is((select count(*) from public.invoice_events where tenant_id = 'bcbcbcbc-0000-4000-8000-000000000001' and event_type = 'tenant.intake_address_changed'), 1::bigint, 'the change is in the audit trail');

select * from finish();
rollback;
