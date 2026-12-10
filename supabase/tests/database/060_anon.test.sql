-- A signed-out visitor reads nothing.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

set local role anon;

select throws_ok($$select * from public.tenants$$, '42501', null, 'anon cannot read tenants');
select throws_ok($$select * from public.memberships$$, '42501', null, 'anon cannot read memberships');
select throws_ok($$select * from public.module_entitlements$$, '42501', null, 'anon cannot read module_entitlements');
select throws_ok($$select * from public.connections$$, '42501', null, 'anon cannot read connections');
select throws_ok($$select * from public.invoices$$, '42501', null, 'anon cannot read invoices');
select throws_ok($$select * from public.invoice_events$$, '42501', null, 'anon cannot read invoice_events');
select throws_ok($$select * from public.tenant_settings$$, '42501', null, 'anon cannot read tenant_settings');
select throws_ok($$select public.is_member('00000000-0000-0000-0000-000000000000')$$, '42501', null, 'anon cannot call is_member');

select * from finish();
rollback;
