-- Week 2 tables: invoice_lines, bank details, ai_calls, inbound_messages, coding, storage.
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

insert into auth.users (id, email) values
  ('11111111-0000-4000-8000-0000000000a1', 'w2_admin@example.test'),
  ('11111111-0000-4000-8000-0000000000a2', 'w2_approver@example.test'),
  ('11111111-0000-4000-8000-0000000000a3', 'w2_viewer@example.test'),
  ('11111111-0000-4000-8000-0000000000b1', 'w2_other@example.test');
insert into public.tenants (id, name, slug) values
  ('11111111-0000-4000-8000-000000000001', 'W2 A', 'w2-a'),
  ('11111111-0000-4000-8000-000000000002', 'W2 B', 'w2-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('11111111-0000-4000-8000-0000000000a1', '11111111-0000-4000-8000-000000000001', 'admin'),
  ('11111111-0000-4000-8000-0000000000a2', '11111111-0000-4000-8000-000000000001', 'approver'),
  ('11111111-0000-4000-8000-0000000000a3', '11111111-0000-4000-8000-000000000001', 'viewer'),
  ('11111111-0000-4000-8000-0000000000b1', '11111111-0000-4000-8000-000000000002', 'admin');

insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('11111111-0000-4000-8000-00000000005a', '11111111-0000-4000-8000-000000000001', 's-a', 'Supplier A'),
  ('11111111-0000-4000-8000-00000000005b', '11111111-0000-4000-8000-000000000002', 's-b', 'Supplier B');
insert into public.invoices (id, tenant_id, source, status) values
  ('11111111-0000-4000-8000-0000000000f1', '11111111-0000-4000-8000-000000000001', 'upload', 'needs_review'),
  ('11111111-0000-4000-8000-0000000000f2', '11111111-0000-4000-8000-000000000002', 'upload', 'needs_review'),
  ('11111111-0000-4000-8000-0000000000f3', '11111111-0000-4000-8000-000000000001', 'upload', 'needs_review');
insert into public.invoice_lines (id, tenant_id, invoice_id, line_no, description, net, nominal) values
  ('11111111-0000-4000-8000-0000000000c1', '11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-0000000000f1', 1, 'A line', 10, '7300'),
  ('11111111-0000-4000-8000-0000000000c2', '11111111-0000-4000-8000-000000000002', '11111111-0000-4000-8000-0000000000f2', 1, 'B line', 10, '7300');
insert into public.supplier_bank_accounts (tenant_id, supplier_id, bank_encrypted, key_version, bank_hash, hash_key_version, display, source) values
  ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-00000000005a', 'cipher', 1, 'hash-a', 1, 'Sort code 99-00-01, account ending 0001', 'invoice'),
  ('11111111-0000-4000-8000-000000000002', '11111111-0000-4000-8000-00000000005b', 'cipher', 1, 'hash-b', 1, 'Sort code 99-00-02, account ending 0002', 'invoice');
insert into public.invoice_bank_details (invoice_id, tenant_id, bank_encrypted, key_version, bank_hash, hash_key_version, display) values
  ('11111111-0000-4000-8000-0000000000f1', '11111111-0000-4000-8000-000000000001', 'cipher', 1, 'hash-a', 1, 'Sort code 99-00-01, account ending 0001'),
  ('11111111-0000-4000-8000-0000000000f2', '11111111-0000-4000-8000-000000000002', 'cipher', 1, 'hash-b', 1, 'Sort code 99-00-02, account ending 0002');
insert into public.ai_calls (tenant_id, invoice_id, purpose, model, input_tokens, output_tokens, latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome) values
  ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-0000000000f1', 'extract', 'claude-haiku-5-5', 5000, 800, 900, 0.0009, 0.79, 0.0711, 'ok'),
  ('11111111-0000-4000-8000-000000000002', '11111111-0000-4000-8000-0000000000f2', 'extract', 'claude-haiku-5-5', 5000, 800, 900, 0.0009, 0.79, 0.0711, 'ok');
insert into public.inbound_messages (id, tenant_id, provider_message_id, status) values
  ('11111111-0000-4000-8000-0000000000e1', '11111111-0000-4000-8000-000000000001', 'pm-a', 'too_large'),
  ('11111111-0000-4000-8000-0000000000e2', '11111111-0000-4000-8000-000000000002', 'pm-b', 'too_large');
insert into public.coding_rules (tenant_id, supplier_id, nominal, source) values
  ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-00000000005a', '7300', 'manual'),
  ('11111111-0000-4000-8000-000000000002', '11111111-0000-4000-8000-00000000005b', '7300', 'manual');
insert into public.supplier_coding_history (tenant_id, supplier_id, nominal, tax_type, uses) values
  ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-00000000005a', '7300', 'INPUT2', 4),
  ('11111111-0000-4000-8000-000000000002', '11111111-0000-4000-8000-00000000005b', '7300', 'INPUT2', 4);

-- Structural gates
select is((select public from storage.buckets where id = 'invoices'), false, 'invoices bucket is private');
select is((select file_size_limit from storage.buckets where id = 'invoices'), 10485760::bigint, 'invoices bucket caps files at 10 MB');
select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname ilike '%invoice%'),
  0::bigint, 'no storage policies grant clients access to invoice files');

-- Append-only ai_calls (even for the owner), and the cascade still works
select throws_ok($$update public.ai_calls set model = 'x'$$, '23001', null, 'ai_calls cannot be updated');
select throws_ok($$delete from public.ai_calls$$, '23001', null, 'ai_calls cannot be deleted directly');
select throws_ok($$truncate public.ai_calls$$, '23001', null, 'ai_calls cannot be truncated');
select ok(not has_table_privilege('service_role', 'public.ai_calls', 'update'), 'service_role cannot update ai_calls');
select ok(not has_table_privilege('service_role', 'public.ai_calls', 'delete'), 'service_role cannot delete ai_calls');

-- Deleting an invoice (an operator task) still removes its ai_calls through the cascade
insert into public.invoices (id, tenant_id, source) values ('11111111-0000-4000-8000-0000000000f4', '11111111-0000-4000-8000-000000000001', 'upload');
insert into public.ai_calls (tenant_id, invoice_id, purpose, model, input_tokens, output_tokens, latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome) values
  ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-0000000000f4', 'extract', 'claude-haiku-5-5', 1, 1, 1, 0, 0.79, 0, 'ok');
select lives_ok($$delete from public.invoices where id = '11111111-0000-4000-8000-0000000000f4'$$, 'an invoice with ai_calls can be deleted by the operator');
select is((select count(*) from public.ai_calls where invoice_id = '11111111-0000-4000-8000-0000000000f4'), 0::bigint, 'its ai_calls went with it');

-- User A: admin of tenant A, aal2
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select is((select count(*) from public.invoice_lines), 1::bigint, 'A sees only own invoice lines');
select is((select count(*) from public.supplier_bank_accounts), 1::bigint, 'A sees only own supplier bank accounts');
select is((select count(*) from public.invoice_bank_details), 1::bigint, 'A sees only own invoice bank details');
select is((select count(*) from public.ai_calls), 1::bigint, 'A sees only own ai_calls');
select is((select count(*) from public.inbound_messages), 1::bigint, 'A sees only own inbound messages');
select is((select count(*) from public.coding_rules), 1::bigint, 'A sees only own coding rules');
select is((select count(*) from public.supplier_coding_history), 1::bigint, 'A sees only own coding history');

select lives_ok($$select display, status from public.supplier_bank_accounts$$, 'bank display columns are readable');
select throws_ok($$select bank_encrypted from public.supplier_bank_accounts$$, '42501', null, 'supplier bank ciphertext is not readable');
select throws_ok($$select bank_hash from public.supplier_bank_accounts$$, '42501', null, 'supplier bank hash is not readable');
select throws_ok($$select * from public.supplier_bank_accounts$$, '42501', null, 'select * on supplier_bank_accounts is refused');
select throws_ok($$select bank_encrypted from public.invoice_bank_details$$, '42501', null, 'invoice bank ciphertext is not readable');
select throws_ok($$select bank_hash from public.invoice_bank_details$$, '42501', null, 'invoice bank hash is not readable');
select lives_ok($$select invoice_id, display from public.invoice_bank_details$$, 'invoice bank display is readable');

select throws_ok($$insert into public.supplier_bank_accounts (tenant_id, supplier_id, bank_encrypted, key_version, bank_hash, hash_key_version, display, source)
  values ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-00000000005a', 'x', 1, 'x', 1, 'x', 'manual')$$,
  '42501', null, 'users cannot write supplier bank accounts');
select throws_ok($$update public.supplier_bank_accounts set status = 'verified'$$, '42501', null, 'users cannot mark bank accounts verified directly');
select throws_ok($$insert into public.ai_calls (tenant_id, purpose, model, input_tokens, output_tokens, latency_ms, cost_usd, usd_gbp_rate, cost_pence, outcome)
  values ('11111111-0000-4000-8000-000000000001', 'extract', 'x', 1, 1, 1, 0, 1, 0, 'ok')$$,
  '42501', null, 'users cannot write ai_calls');
select throws_ok($$insert into public.invoice_lines (tenant_id, invoice_id, line_no) values ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-0000000000f1', 2)$$,
  '42501', null, 'users cannot create invoice lines');

-- Lines: coding columns only; other tenant untouched
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '11111111-0000-4000-8000-0000000000c1'$$), 1::bigint, 'admin can recode a line');
select throws_ok($$update public.invoice_lines set net = 999 where id = '11111111-0000-4000-8000-0000000000c1'$$, '42501', null, 'users cannot change line amounts');
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '11111111-0000-4000-8000-0000000000c2'$$), 0::bigint, 'admin cannot recode another tenant line');

-- Inbound alerts: acknowledge only as yourself
select is(tests.rows_updated($$update public.inbound_messages set alert_acknowledged_at = now(), alert_acknowledged_by = '11111111-0000-4000-8000-0000000000a1' where id = '11111111-0000-4000-8000-0000000000e1'$$),
  1::bigint, 'admin can acknowledge an alert as themselves');
select throws_ok($$update public.inbound_messages set alert_acknowledged_at = now(), alert_acknowledged_by = '11111111-0000-4000-8000-0000000000a2' where id = '11111111-0000-4000-8000-0000000000e1'$$,
  '42501', null, 'cannot acknowledge an alert as someone else');
select throws_ok($$update public.inbound_messages set status = 'processed' where id = '11111111-0000-4000-8000-0000000000e1'$$, '42501', null, 'users cannot change message status');
select is(tests.rows_updated($$update public.inbound_messages set alert_acknowledged_at = now(), alert_acknowledged_by = '11111111-0000-4000-8000-0000000000a1' where id = '11111111-0000-4000-8000-0000000000e2'$$),
  0::bigint, 'cannot acknowledge another tenant alert');

-- Coding rules: roles
-- Review Tier 1, finding 5: rules are written by the system and the operator, never directly by a person (a rule's
-- author could otherwise approve the invoices their rule coded).
select throws_ok($$insert into public.coding_rules (tenant_id, match_text, nominal, source, created_by)
  values ('11111111-0000-4000-8000-000000000001', 'stamps', '7400', 'manual', '11111111-0000-4000-8000-0000000000a1')$$, '42501', null, 'admin: add a coding rule directly -> REFUSED');
select throws_ok($$insert into public.coding_rules (tenant_id, match_text, nominal, source) values ('11111111-0000-4000-8000-000000000002', 'x', '7400', 'manual')$$,
  '42501', null, 'cannot add a coding rule to another tenant');
select throws_ok($$insert into public.supplier_coding_history (tenant_id, supplier_id, nominal, uses) values ('11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-00000000005a', '7400', 1)$$,
  '42501', null, 'users cannot write coding history');

-- Posted invoices are frozen for line edits
reset role;
update public.invoices set status = 'posted', posted_at = now() where id = '11111111-0000-4000-8000-0000000000f3';
insert into public.invoice_lines (id, tenant_id, invoice_id, line_no, nominal) values
  ('11111111-0000-4000-8000-0000000000c3', '11111111-0000-4000-8000-000000000001', '11111111-0000-4000-8000-0000000000f3', 1, '7300');
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '11111111-0000-4000-8000-0000000000c3'$$), 0::bigint, 'lines of a posted invoice cannot be recoded');

-- Viewer: read only
reset role;
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.invoice_lines), 2::bigint, 'viewer can read lines');
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400'$$), 0::bigint, 'viewer cannot recode lines');
select throws_ok($$insert into public.coding_rules (tenant_id, match_text, nominal, source) values ('11111111-0000-4000-8000-000000000001', 'x', '7400', 'manual')$$,
  '42501', null, 'viewer cannot add coding rules');
select is(tests.rows_updated($$update public.inbound_messages set alert_acknowledged_at = now(), alert_acknowledged_by = '11111111-0000-4000-8000-0000000000a3'$$),
  0::bigint, 'viewer cannot acknowledge alerts');

-- Approver without a second factor (aal1)
reset role;
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000a2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7500' where id = '11111111-0000-4000-8000-0000000000c1'$$), 0::bigint, 'aal1 approver cannot recode lines');
select throws_ok($$insert into public.coding_rules (tenant_id, match_text, nominal, source) values ('11111111-0000-4000-8000-000000000001', 'y', '7400', 'manual')$$,
  '42501', null, 'aal1 approver cannot add coding rules');

-- Other tenant cannot read A's secrets either
reset role;
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000b1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from public.supplier_bank_accounts where tenant_id = '11111111-0000-4000-8000-000000000001'), 0::bigint, 'B cannot see A supplier bank accounts');
select is((select count(*) from public.invoice_lines where tenant_id = '11111111-0000-4000-8000-000000000001'), 0::bigint, 'B cannot see A lines');

-- Storage: no client access to invoice files. A real object is stored first, in the user's own tenant
-- folder, so "sees nothing" proves the policies refuse it rather than that the bucket was empty.
reset role;
insert into storage.objects (bucket_id, name) values ('invoices', '11111111-0000-4000-8000-000000000001/11111111-0000-4000-8000-0000000000f1.pdf');
select is((select count(*) from storage.objects where bucket_id = 'invoices' and name = '11111111-0000-4000-8000-000000000001/11111111-0000-4000-8000-0000000000f1.pdf'), 1::bigint, 'a test invoice file exists (as the server)');
-- No policy on storage.objects may apply to every bucket: each must be tied to a specific bucket_id.
select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and coalesce(qual, '') not ilike '%bucket_id%' and coalesce(with_check, '') not ilike '%bucket_id%'),
  0::bigint, 'no storage policy is bucket-agnostic');
select is((select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
             and (coalesce(qual, '') ilike '%invoices%' or coalesce(with_check, '') ilike '%invoices%')),
  0::bigint, 'no storage policy mentions the invoices bucket');
select set_config('request.jwt.claims', '{"sub":"11111111-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select is((select count(*) from storage.objects where bucket_id = 'invoices'), 0::bigint, 'an admin cannot list invoice files, even in their own tenant folder');
select is(tests.rows_updated($$update storage.objects set name = 'x' where bucket_id = 'invoices'$$), 0::bigint, 'an admin cannot rename invoice files');
-- Storage refuses direct deletes outright (its own trigger), on top of RLS.
select throws_ok($$delete from storage.objects where bucket_id = 'invoices'$$, null, null, 'an admin cannot delete invoice files');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('invoices', '11111111-0000-4000-8000-000000000001/new.pdf')$$,
  '42501', null, 'an admin cannot write invoice files directly');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select is((select count(*) from storage.objects where bucket_id = 'invoices'), 0::bigint, 'anonymous users cannot list invoice files');
reset role;

select * from finish();
rollback;
