-- Migration 0023: statuses and checks are decided by the system. Users may edit and make the human
-- decisions (needs review, approve, reject), but never write checks or a system status.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated;
create function tests.rows_updated(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function tests.rows_updated(text) to authenticated;

insert into auth.users (id, email) values ('33333333-0000-4000-8000-0000000000a1', 'd4_admin@example.test');
insert into public.tenants (id, name, slug) values ('33333333-0000-4000-8000-000000000001', 'D4 A', 'd4-a');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values ('33333333-0000-4000-8000-0000000000a1', '33333333-0000-4000-8000-000000000001', 'admin');
-- As the server: invoices in each system status.
insert into public.invoices (id, tenant_id, source, status, checks, checked_at) values
  ('33333333-0000-4000-8000-0000000000f1', '33333333-0000-4000-8000-000000000001', 'upload', 'needs_review', '{"label":"Check coding"}', now()),
  ('33333333-0000-4000-8000-0000000000f2', '33333333-0000-4000-8000-000000000001', 'upload', 'flagged', '{"label":"Bank details differ"}', now()),
  ('33333333-0000-4000-8000-0000000000f3', '33333333-0000-4000-8000-000000000001', 'upload', 'ready', '{"label":"5 of 5 passed"}', now());
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values ('33333333-0000-4000-8000-0000000000e1', '33333333-0000-4000-8000-000000000001', 'x-d4', 'D4 Supplier Ltd');
update public.invoices set supplier_id = '33333333-0000-4000-8000-0000000000e1', nominal_suggested = '5010' where tenant_id = '33333333-0000-4000-8000-000000000001';
insert into public.invoices (id, tenant_id, source, status, checks, checked_at, supplier_id, nominal_suggested) values
  ('33333333-0000-4000-8000-0000000000f4', '33333333-0000-4000-8000-000000000001', 'upload', 'ready', '{"label":"5 of 5 passed"}', now(), '33333333-0000-4000-8000-0000000000e1', '5010');
select pass('the server can write any status and checks');

select has_column('public', 'invoices', 'checked_at', 'invoices record when they were checked');
select has_column('public', 'invoices', 'coding_reason', 'invoices record why a code was suggested');

select set_config('request.jwt.claims', '{"sub":"33333333-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

-- Creating invoices
select lives_ok($$insert into public.invoices (tenant_id, source) values ('33333333-0000-4000-8000-000000000001', 'upload')$$, 'a user can create a received invoice');
select throws_ok($$insert into public.invoices (tenant_id, source, status) values ('33333333-0000-4000-8000-000000000001', 'upload', 'ready')$$,
  '42501', null, 'a user cannot create an invoice as ready');
select throws_ok($$insert into public.invoices (tenant_id, source, checks) values ('33333333-0000-4000-8000-000000000001', 'upload', '{"label":"5 of 5 passed"}')$$,
  '42501', null, 'a user cannot create an invoice with checks');
select throws_ok($$insert into public.invoices (tenant_id, source, coding_source, coding_confidence) values ('33333333-0000-4000-8000-000000000001', 'upload', 'history', 95)$$,
  '42501', null, 'a user cannot create an invoice with coding confidence');

-- Checks and readings
select throws_ok($$update public.invoices set checks = '{"label":"5 of 5 passed"}' where id = '33333333-0000-4000-8000-0000000000f2'$$,
  '42501', null, 'a user cannot rewrite checks');
select throws_ok($$update public.invoices set coding_confidence = 99 where id = '33333333-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'a user cannot raise coding confidence');
select throws_ok($$update public.invoices set checked_at = null where id = '33333333-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'a user cannot clear the checked time to trigger a re-check');
select throws_ok($$update public.invoices set supplier_match = '{"method":"exact"}' where id = '33333333-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'a user cannot change the supplier match');

-- Statuses
select throws_ok($$update public.invoices set status = 'ready' where id = '33333333-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'a user cannot mark an invoice ready');
select throws_ok($$update public.invoices set approver_id = '33333333-0000-4000-8000-0000000000a1', approved_at = now(), status = 'approved' where id = '33333333-0000-4000-8000-0000000000f2'$$,
  '42501', null, 'a flagged invoice cannot be approved');
select throws_ok($$update public.invoices set status = 'flagged' where id = '33333333-0000-4000-8000-0000000000f1'$$,
  '42501', null, 'a user cannot set flagged');
select throws_ok($$update public.invoices set status = 'posted' where id = '33333333-0000-4000-8000-0000000000f3'$$,
  '42501', null, 'a user cannot set posted');

-- Human decisions go through the decision functions (migration 0025)
select is(tests.rows_updated($$update public.invoices set nominal_suggested = '7400' where id = '33333333-0000-4000-8000-0000000000f1'$$), 1::bigint, 'a user can change the nominal code');
select throws_ok($$select public.approve_invoice('33333333-0000-4000-8000-0000000000f1')$$, '42501', 'You changed the coding of this invoice, so someone else must approve it.', 'whoever recoded an invoice cannot approve it');
select lives_ok($$select public.approve_invoice('33333333-0000-4000-8000-0000000000f4', null, false)$$, 'a checked ready invoice can be approved by a person');
select lives_ok($$select public.reject_invoice('33333333-0000-4000-8000-0000000000f2', 'Not ours')$$, 'a flagged invoice can be rejected, with a comment');
select lives_ok($$select public.send_back_to_review('33333333-0000-4000-8000-0000000000f3', 'Check the VAT')$$, 'a ready invoice can be sent back to review, with a comment');

reset role;
select ok(not has_function_privilege('authenticated', 'public.invoices_protect_decided()', 'execute'), 'users cannot call the guard function directly');

select * from finish();
rollback;
