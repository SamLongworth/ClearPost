-- The job queue is reachable only by the service role.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Jobs left by other test runs on the shared local database (browser and integration tests) would be claimed
-- first; set them aside for this test (the transaction is rolled back at the end).
update public.jobs set run_after = now() + interval '1 day' where status = 'queued';
update public.jobs set status = 'succeeded' where status = 'running';

insert into auth.users (id, email) values ('99999999-0000-4000-8000-0000000000a1', 'jobs_admin@example.test');
insert into public.tenants (id, name, slug) values ('99999999-0000-4000-8000-000000000001', 'Jobs', 'jobs-t');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('99999999-0000-4000-8000-0000000000a1', '99999999-0000-4000-8000-000000000001', 'admin');
insert into public.jobs (id, tenant_id, type, idempotency_key) values
  ('99999999-0000-4000-8000-0000000000e1', '99999999-0000-4000-8000-000000000001', 'test', 'k1');

select throws_ok(
  $$insert into public.jobs (tenant_id, type, idempotency_key) values ('99999999-0000-4000-8000-000000000001', 'test', 'k1')$$,
  '23505', null, 'an idempotency key is unique per tenant');

select set_config('request.jwt.claims', '{"sub":"99999999-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select throws_ok($$select * from public.jobs$$, '42501', null, 'members cannot read jobs');
select throws_ok($$insert into public.jobs (tenant_id, type) values ('99999999-0000-4000-8000-000000000001', 'x')$$,
  '42501', null, 'members cannot enqueue jobs');
select throws_ok($$select * from public.claim_jobs('w', 1)$$, '42501', null, 'members cannot claim jobs');

reset role;
set local role anon;
select throws_ok($$select * from public.jobs$$, '42501', null, 'anon cannot read jobs');

reset role;
set local role service_role;
select is((select count(*) from public.claim_jobs('worker-1', 10) where id = '99999999-0000-4000-8000-0000000000e1'),
  1::bigint, 'service role claims a due job');
select is((select status::text from public.jobs where id = '99999999-0000-4000-8000-0000000000e1'), 'running', 'claimed job is running');
select is((select attempts from public.jobs where id = '99999999-0000-4000-8000-0000000000e1'), 1, 'claiming counts an attempt');
select is((select count(*) from public.claim_jobs('worker-2', 10) where id = '99999999-0000-4000-8000-0000000000e1'),
  0::bigint, 'a running job is not claimed twice');

select * from finish();
rollback;
