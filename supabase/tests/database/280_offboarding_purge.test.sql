-- Migration 0043: purging an offboarded organisation. Only the service role, only after offboarding and the
-- agreed period, only with the slug typed again; everything of that organisation goes, nothing of another;
-- the purge is logged; and the append-only guards are back on afterwards.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values ('efefefef-0000-4000-8000-0000000000a1', 'purge_admin@example.test');
insert into public.tenants (id, name, slug) values
  ('efefefef-0000-4000-8000-000000000001', 'Leaving Ltd', 'leaving'),
  ('efefefef-0000-4000-8000-000000000002', 'Staying Ltd', 'staying');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values ('efefefef-0000-4000-8000-0000000000a1', 'efefefef-0000-4000-8000-000000000001', 'admin');
insert into public.invoices (id, tenant_id, source, status) values
  ('efefefef-0000-4000-8000-0000000000f1', 'efefefef-0000-4000-8000-000000000001', 'upload', 'received'),
  ('efefefef-0000-4000-8000-0000000000f2', 'efefefef-0000-4000-8000-000000000002', 'upload', 'received');
insert into public.invoice_events (tenant_id, invoice_id, actor_type, event_type, detail) values
  ('efefefef-0000-4000-8000-000000000001', 'efefefef-0000-4000-8000-0000000000f1', 'system', 'invoice.received', '{"summary":"Received"}'),
  ('efefefef-0000-4000-8000-000000000002', 'efefefef-0000-4000-8000-0000000000f2', 'system', 'invoice.received', '{"summary":"Received"}');
insert into public.ai_calls (tenant_id, invoice_id, purpose, model, input_tokens, output_tokens, latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome) values
  ('efefefef-0000-4000-8000-000000000001', 'efefefef-0000-4000-8000-0000000000f1', 'extract', 'claude-haiku-5-5', 100, 10, 5, 0.001, 0.79, 0.079, 'ok'),
  ('efefefef-0000-4000-8000-000000000002', 'efefefef-0000-4000-8000-0000000000f2', 'extract', 'claude-haiku-5-5', 100, 10, 5, 0.001, 0.79, 0.079, 'ok');

-- ================================================================== who may call it
select ok(not has_function_privilege('authenticated', 'public.operator_purge_tenant(uuid, text, text, text, integer)', 'execute'), 'signed-in users cannot purge');
select ok(not has_function_privilege('anon', 'public.operator_purge_tenant(uuid, text, text, text, integer)', 'execute'), 'anonymous callers cannot purge');
select ok(has_function_privilege('service_role', 'public.operator_purge_tenant(uuid, text, text, text, integer)', 'execute'), 'the service role (the operator script) can');

-- ================================================================== what it refuses
select throws_ok($$select public.operator_purge_tenant('efefefef-0000-4000-8000-000000000001', 'leaving', 'Sam', 'Contract ended', 0)$$,
  '22023', 'this organisation has not been offboarded (run the stop step first)', 'not offboarded yet -> REFUSED');
update public.tenants set offboarded_at = now() - interval '10 days' where id = 'efefefef-0000-4000-8000-000000000001';
select throws_ok($$select public.operator_purge_tenant('efefefef-0000-4000-8000-000000000001', 'staying', 'Sam', 'Contract ended', 0)$$,
  '22023', 'the slug does not match this organisation', 'the wrong slug -> REFUSED');
select throws_ok($$select public.operator_purge_tenant('efefefef-0000-4000-8000-000000000001', 'leaving', 'Sam', 'Contract ended', 30)$$,
  '22023', null, 'before the agreed period has passed -> REFUSED');
select throws_ok($$select public.operator_purge_tenant('efefefef-0000-4000-8000-000000000001', 'leaving', ' ', 'Contract ended', 0)$$,
  '22023', 'say who is purging and why', 'no operator named -> REFUSED');
select is((select count(*) from public.invoice_events where tenant_id = 'efefefef-0000-4000-8000-000000000001' and event_type <> 'module.entitlement_changed'), 1::bigint, 'after the refusals, nothing has been deleted');

-- ================================================================== the purge
update public.tenants set offboarded_at = now() - interval '40 days' where id = 'efefefef-0000-4000-8000-000000000001';
select is(public.operator_purge_tenant('efefefef-0000-4000-8000-000000000001', 'leaving', 'Sam', 'Contract ended; 30 days agreed', 30)->>'audit_events', '2', 'purges, reporting what it held (its event and the module grant)');
select is((select count(*) from public.tenants where id = 'efefefef-0000-4000-8000-000000000001'), 0::bigint, 'the organisation is gone');
select is((select count(*) from public.invoices where tenant_id = 'efefefef-0000-4000-8000-000000000001'), 0::bigint, 'its invoices are gone');
select is((select count(*) from public.invoice_events where tenant_id = 'efefefef-0000-4000-8000-000000000001'), 0::bigint, 'its audit trail is gone');
select is((select count(*) from public.ai_calls where tenant_id = 'efefefef-0000-4000-8000-000000000001'), 0::bigint, 'its AI cost records are gone');
select is((select count(*) from public.memberships where tenant_id = 'efefefef-0000-4000-8000-000000000001'), 0::bigint, 'its memberships are gone');
select is((select count(*) from public.invoice_events where tenant_id = 'efefefef-0000-4000-8000-000000000002' and event_type <> 'module.entitlement_changed'), 1::bigint, 'another organisation keeps its audit trail');
select is((select count(*) from public.invoices where tenant_id = 'efefefef-0000-4000-8000-000000000002'), 1::bigint, 'and its invoices');
select results_eq($$select tenant_slug, operator, reason from public.ops_purge_log where tenant_id = 'efefefef-0000-4000-8000-000000000001'$$,
  $$values ('leaving', 'Sam', 'Contract ended; 30 days agreed')$$, 'the purge is logged, and the log outlives the organisation');

-- ================================================================== the guards are back on
select throws_ok($$delete from public.invoice_events where tenant_id = 'efefefef-0000-4000-8000-000000000002'$$, '23001', null, 'the audit trail is append-only again afterwards');
select throws_ok($$delete from public.ai_calls where tenant_id = 'efefefef-0000-4000-8000-000000000002'$$, null, null, 'and so are the AI cost records');
select ok(not has_table_privilege('service_role', 'public.ops_purge_log', 'delete') and not has_table_privilege('service_role', 'public.ops_purge_log', 'update'),
  'the service role cannot change or delete the purge log');

select * from finish();
rollback;
