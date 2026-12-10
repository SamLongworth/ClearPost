-- Migration 0050 (end-to-end review, Tier 2): the job queue with modules switched off, jobs that outlive their time
-- limit, the type filter, the operator's backlog, and emails suppressed when accounts payable stops.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.tenants (id, name, slug) values
  ('34000000-0000-4000-8000-000000000001', 'Tier2 on', 't2-on'),
  ('34000000-0000-4000-8000-000000000002', 'Tier2 off', 't2-off');
select public.operator_set_entitlement('t2-on', 'ap', 'active', null, null, 'test', 'on');

-- Only this test's jobs are due (anything else is pushed into the future for the duration of the test).
update public.jobs set run_after = now() + interval '1 day' where status = 'queued';
update public.jobs set status = 'succeeded' where status = 'running';

-- ================================================================== keeping Xero alive is organisation-level
select is(public.job_module('xero.keepalive'), null, 'xero.keepalive runs whatever modules are active (the token must not expire)');
select is(public.job_module('xero.sync'), 'ap', 'xero.sync is still accounts payable work');
select ok('34000000-0000-4000-8000-000000000001' in (select public.live_module_tenants('ap')), 'live_module_tenants lists an organisation with accounts payable live');
select ok('34000000-0000-4000-8000-000000000002' not in (select public.live_module_tenants('ap')), '... not one without it');

insert into public.jobs (tenant_id, type, payload, idempotency_key, run_after) values
  ('34000000-0000-4000-8000-000000000002', 'xero.keepalive', '{"connectionId":"x"}', 't2-keepalive', now() - interval '1 minute'),
  ('34000000-0000-4000-8000-000000000002', 'invoice.extract', '{"invoiceId":"x"}', 't2-held', now() - interval '2 hours'),
  ('34000000-0000-4000-8000-000000000001', 'invoice.extract', '{"invoiceId":"y"}', 't2-extract', now() - interval '1 minute'),
  ('34000000-0000-4000-8000-000000000001', 'email.deliver', '{"emailId":"z"}', 't2-email', now() - interval '1 minute');

-- ================================================================== the operator's backlog ignores held jobs
select is((select waiting from public.ops_queue_backlog()), 3::bigint, 'the backlog counts the runnable jobs, not the held one');
select ok((select oldest_due from public.ops_queue_backlog()) > now() - interval '1 hour', '... so the held job (two hours old) does not make the queue look stuck');

-- ================================================================== the type filter
select set_eq($$select type from public.claim_jobs('t2', 10, interval '10 minutes', array['email.deliver', 'xero.keepalive'])$$,
  array['email.deliver', 'xero.keepalive'], 'with a type filter only those types are claimed (and the keepalive of an organisation without accounts payable runs)');
select set_eq($$select type from public.claim_jobs('t2', 10)$$, array['invoice.extract'], 'without a filter: the remaining runnable job; the held one stays');
select is((select status::text from public.jobs where idempotency_key = 't2-held'), 'queued', 'the held job is still queued');

-- ================================================================== a job that keeps outliving its time limit
update public.jobs set status = 'running', locked_at = now() - interval '20 minutes', attempts = max_attempts where idempotency_key = 't2-extract';
select is((select count(*) from public.claim_jobs('t2', 10)), 0::bigint, 'a stale job that used all its attempts is not claimed again');
select results_eq($$select status::text, left(last_error, 40) from public.jobs where idempotency_key = 't2-extract'$$,
  $$values ('dead', 'Stopped: it ran past its time limit on e')$$, '... it is stopped, with the reason');
update public.jobs set status = 'running', locked_at = now() - interval '20 minutes', attempts = 1 where idempotency_key = 't2-email';
select set_eq($$select type from public.claim_jobs('t2', 10)$$, array['email.deliver'], 'a stale job with attempts left is still claimed again');

-- ================================================================== emails suppressed when accounts payable stops
insert into public.email_outbox (tenant_id, template, to_address, subject, body_text, state) values
  ('34000000-0000-4000-8000-000000000001', 'invoice_assigned', 'a@example.test', 's', 'b', 'queued'),
  ('34000000-0000-4000-8000-000000000001', 'password_reset', 'b@example.test', 's', 'b', 'queued');
select public.operator_set_entitlement('t2-on', 'ap', 'suspended', null, null, 'test', 'off');
select results_eq($$select template, state from public.email_outbox where tenant_id = '34000000-0000-4000-8000-000000000001' order by template$$,
  $$values ('invoice_assigned'::text, 'suppressed'::text), ('password_reset', 'queued')$$,
  'suspending accounts payable suppresses its queued emails, not a password reset');

-- ================================================================== who may execute
select is(
  (select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('email_template_module', 'live_module_tenants', 'ops_queue_backlog', 'claim_jobs')
      and (p.proacl is null or has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
  null, 'the new functions are server-only');

select * from finish();
rollback;
