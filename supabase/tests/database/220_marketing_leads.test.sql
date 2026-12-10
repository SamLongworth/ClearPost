-- Marketing leads (migrations 0035 and 0038): the lead store is reachable only by the service role, through one function that
-- rate-limits. Each test name says what is attempted and what happens.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select has_table('marketing', 'leads', 'the leads table exists in the marketing schema');
select ok(not has_schema_privilege('anon', 'marketing', 'usage'), 'anon has no usage on the marketing schema');
select ok(not has_schema_privilege('authenticated', 'marketing', 'usage'), 'authenticated has no usage on the marketing schema');
select ok(not has_table_privilege('anon', 'marketing.leads', 'select'), 'anon cannot select from leads');
select ok(not has_table_privilege('anon', 'marketing.leads', 'insert'), 'anon cannot insert into leads');
select ok(not has_table_privilege('authenticated', 'marketing.leads', 'select'), 'authenticated cannot select from leads');
select ok(not has_table_privilege('authenticated', 'marketing.leads', 'insert'), 'authenticated cannot insert into leads');
select ok(not has_table_privilege('authenticated', 'marketing.leads', 'update'), 'authenticated cannot update leads');
select ok(not has_table_privilege('authenticated', 'marketing.leads', 'delete'), 'authenticated cannot delete from leads');
select ok(has_table_privilege('service_role', 'marketing.leads', 'insert'), 'the service role can insert into leads');
select ok((select relrowsecurity from pg_class where oid = 'marketing.leads'::regclass), 'row level security is on');
select is((select count(*)::int from pg_policies where schemaname = 'marketing'), 0, 'there are no policies: nothing is reachable through RLS');
select ok(not has_function_privilege('anon', 'public.marketing_submit_lead(text, text, text, text, text, text)', 'execute'), 'anon cannot run marketing_submit_lead');
select ok(not has_function_privilege('authenticated', 'public.marketing_submit_lead(text, text, text, text, text, text)', 'execute'), 'authenticated cannot run marketing_submit_lead');
select ok(has_function_privilege('service_role', 'public.marketing_submit_lead(text, text, text, text, text, text)', 'execute'), 'the service role can run marketing_submit_lead');
select ok(not has_table_privilege('anon', 'marketing.leads', 'update'), 'anon cannot update leads');
select ok(not has_table_privilege('anon', 'marketing.leads', 'delete'), 'anon cannot delete from leads');
select ok(not has_table_privilege('public', 'marketing.leads', 'select'), 'public (every role) cannot select from leads');

-- The readiness probe (migration 0038): the service role only, and it writes and returns nothing but true.
select ok(not has_function_privilege('anon', 'public.marketing_leads_ready()', 'execute'), 'anon cannot run marketing_leads_ready');
select ok(not has_function_privilege('authenticated', 'public.marketing_leads_ready()', 'execute'), 'authenticated cannot run marketing_leads_ready');
select ok(has_function_privilege('service_role', 'public.marketing_leads_ready()', 'execute'), 'the service role can run marketing_leads_ready');
select is(public.marketing_leads_ready(), true, 'marketing_leads_ready: the table and the insert function are in place');

-- Through the function: a valid lead is stored.
select is(public.marketing_submit_lead('a@example.test', 'Xero', null, null, repeat('a', 64)), 'ok', 'a valid lead is stored');
select is((select count(*)::int from marketing.leads where email = 'a@example.test'), 1, 'exactly one row was written');
select is(public.marketing_submit_lead('b@example.test', 'Other', 'Pastel', 'Hello', repeat('b', 64)), 'ok', 'a lead with Other, a system name and a comment is stored');

-- The optional phone number (migration 0040): stored in its own column; the five-argument call still works.
select is(public.marketing_submit_lead('p@example.test', 'Xero', null, null, repeat('f', 64), '07700 900123'), 'ok', 'a lead with a phone number is stored');
select is((select phone from marketing.leads where email = 'p@example.test'), '07700 900123', 'the phone number is in its own column');
select is((select phone from marketing.leads where email = 'a@example.test'), null, 'a lead without one has a null phone');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Xero', null, null, repeat('c', 64), '123')$$, '23514', null, 'a phone number under 7 characters is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Xero', null, null, repeat('c', 64), repeat('1', 31))$$, '23514', null, 'a phone number over 30 characters is rejected');

-- Constraints reject bad values.
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Pastel', null, null, repeat('c', 64))$$, '23514', null, 'an accounting system outside the six is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Other', null, null, repeat('c', 64))$$, '23514', null, 'Other without a system name is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Xero', 'Pastel', null, repeat('c', 64))$$, '23514', null, 'a system name with a choice other than Other is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Other', repeat('x', 101), null, repeat('c', 64))$$, '23514', null, 'a system name over 100 characters is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Xero', null, repeat('x', 501), repeat('c', 64))$$, '23514', null, 'a comment over 500 characters is rejected');
select throws_ok($$select public.marketing_submit_lead(' c@example.test', 'Xero', null, null, repeat('c', 64))$$, '23514', null, 'an email with surrounding spaces is rejected');
select throws_ok($$select public.marketing_submit_lead('c@example.test', 'Xero', null, null, 'short')$$, '23514', null, 'a missing or too-short IP hash is rejected');

-- Rate limit: the sixth within an hour from one IP hash is refused and stores nothing.
select is(public.marketing_submit_lead('r1@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'rate limit: 1st');
select is(public.marketing_submit_lead('r2@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'rate limit: 2nd');
select is(public.marketing_submit_lead('r3@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'rate limit: 3rd');
select is(public.marketing_submit_lead('r4@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'rate limit: 4th');
select is(public.marketing_submit_lead('r5@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'rate limit: 5th');
select is(public.marketing_submit_lead('r6@example.test', 'Sage', null, null, repeat('d', 64)), 'rate_limited', 'rate limit: 6th is refused');
select is((select count(*)::int from marketing.leads where ip_hash = repeat('d', 64)), 5, 'the refused one stored nothing');
select is(public.marketing_submit_lead('e@example.test', 'Sage', null, null, repeat('e', 64)), 'ok', 'a different IP hash is not affected');
update marketing.leads set created_at = now() - interval '2 hours' where ip_hash = repeat('d', 64);
select is(public.marketing_submit_lead('r7@example.test', 'Sage', null, null, repeat('d', 64)), 'ok', 'after an hour the same IP hash can submit again');

select * from finish();
rollback;
