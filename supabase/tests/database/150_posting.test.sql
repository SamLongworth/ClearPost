-- Week 3, stage 2 (migration 0026): posting to Xero. Each test name says what is attempted and what happens.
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
create function tests.as_user(p_uid uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

-- ------------------------------------------------------------------ fixtures (as the server)
-- a1 admin, a2 approver, a3 approver, a4 viewer; b1 admin of another tenant.
insert into auth.users (id, email) values
  ('66666666-0000-4000-8000-0000000000a1', 'post_admin@example.test'),
  ('66666666-0000-4000-8000-0000000000a2', 'post_approver@example.test'),
  ('66666666-0000-4000-8000-0000000000a3', 'post_approver2@example.test'),
  ('66666666-0000-4000-8000-0000000000a4', 'post_viewer@example.test'),
  ('66666666-0000-4000-8000-0000000000b1', 'post_other@example.test');
insert into public.tenants (id, name, slug) values
  ('66666666-0000-4000-8000-000000000001', 'Posting A', 'posting-a'),
  ('66666666-0000-4000-8000-000000000002', 'Posting B', 'posting-b');
insert into public.module_entitlements (tenant_id, module_key) select t.id, 'ap' from public.tenants t on conflict do nothing; -- module entitlements (0047): test organisations have accounts payable
insert into public.memberships (user_id, tenant_id, role) values
  ('66666666-0000-4000-8000-0000000000a1', '66666666-0000-4000-8000-000000000001', 'admin'),
  ('66666666-0000-4000-8000-0000000000a2', '66666666-0000-4000-8000-000000000001', 'approver'),
  ('66666666-0000-4000-8000-0000000000a3', '66666666-0000-4000-8000-000000000001', 'approver'),
  ('66666666-0000-4000-8000-0000000000a4', '66666666-0000-4000-8000-000000000001', 'viewer'),
  ('66666666-0000-4000-8000-0000000000b1', '66666666-0000-4000-8000-000000000002', 'admin');
insert into public.suppliers (id, tenant_id, xero_contact_id, name) values
  ('66666666-0000-4000-8000-0000000000e1', '66666666-0000-4000-8000-000000000001', 'x-posting', 'Posting Supplier Ltd');
insert into public.invoices (id, tenant_id, source, status, checked_at, supplier_id, nominal_suggested, gross) values
  ('66666666-0000-4000-8000-0000000000f1', '66666666-0000-4000-8000-000000000001', 'upload', 'ready', now(), '66666666-0000-4000-8000-0000000000e1', '5010', 120),
  ('66666666-0000-4000-8000-0000000000f2', '66666666-0000-4000-8000-000000000001', 'upload', 'ready', now(), '66666666-0000-4000-8000-0000000000e1', '5010', 120);
insert into public.invoice_lines (id, tenant_id, invoice_id, line_no, net, nominal) values
  ('66666666-0000-4000-8000-0000000000c1', '66666666-0000-4000-8000-000000000001', '66666666-0000-4000-8000-0000000000f1', 1, 100, '5010');

select has_table('public', 'xero_postings', 'each posting is checkpointed in xero_postings');

set local role authenticated;

-- ================================================================== approve and post queues the posting
select tests.as_user('66666666-0000-4000-8000-0000000000a2');
select lives_ok($$select public.approve_invoice('66666666-0000-4000-8000-0000000000f1', null, true)$$, 'approver approves and posts -> ALLOWED');
select ok((select attempt = 1 and state = 'queued' from public.xero_postings where invoice_id = '66666666-0000-4000-8000-0000000000f1'),
  '...a posting row is created, attempt 1, queued');
select lives_ok($$select public.approve_invoice('66666666-0000-4000-8000-0000000000f2', null, false)$$, 'approver approves without posting -> ALLOWED');
select is((select count(*) from public.xero_postings where invoice_id = '66666666-0000-4000-8000-0000000000f2'), 0::bigint,
  '...and nothing is queued for posting');

reset role;
select is((select count(*) from public.jobs where type = 'invoice.post' and idempotency_key = 'invoice.post:66666666-0000-4000-8000-0000000000f1:1'), 1::bigint,
  'the posting job is queued once, keyed by invoice and attempt');
select is((select count(*) from public.jobs where type = 'invoice.post' and payload->>'invoiceId' = '66666666-0000-4000-8000-0000000000f2'), 0::bigint,
  'no posting job for an invoice approved without posting');

-- The worker fails the posting (as the server).
update public.invoices set status = 'failed', error = 'The nominal code 5010 is archived in Xero.' where id = '66666666-0000-4000-8000-0000000000f1';
update public.xero_postings set state = 'failed', failure_code = 'account_archived', failure_reason = 'The nominal code 5010 is archived in Xero.',
  xero_message = 'Account code ''5010'' has been archived, or deleted.' where invoice_id = '66666666-0000-4000-8000-0000000000f1';
set local role authenticated;

-- ================================================================== who sees what
select tests.as_user('66666666-0000-4000-8000-0000000000a4');
select is((select failure_code from public.xero_postings where invoice_id = '66666666-0000-4000-8000-0000000000f1'), 'account_archived',
  'viewer: read the posting state and reason -> visible');
select throws_ok($$select xero_message from public.xero_postings$$, '42501', null, 'viewer: read Xero''s message from the table -> REFUSED');
select is(public.posting_xero_message('66666666-0000-4000-8000-0000000000f1'), null, 'viewer: read Xero''s message through the function -> nothing');
select tests.as_user('66666666-0000-4000-8000-0000000000a3');
select is(public.posting_xero_message('66666666-0000-4000-8000-0000000000f1'), 'Account code ''5010'' has been archived, or deleted.',
  'approver: read Xero''s message -> visible');
select throws_ok($$select xero_message from public.xero_postings$$, '42501', null, 'approver: read Xero''s message from the table directly -> REFUSED');
select tests.as_user('66666666-0000-4000-8000-0000000000a3', 'aal1');
select is((select count(*) from public.xero_postings), 0::bigint, 'approver without two-step verification: read postings -> none visible');
select is(public.posting_xero_message('66666666-0000-4000-8000-0000000000f1'), null, 'approver without two-step verification: read Xero''s message -> nothing');
select tests.as_user('66666666-0000-4000-8000-0000000000b1');
select is((select count(*) from public.xero_postings), 0::bigint, 'admin of another tenant: read postings -> none visible');
select is(public.posting_xero_message('66666666-0000-4000-8000-0000000000f1'), null, 'admin of another tenant: read Xero''s message -> nothing');

-- ================================================================== nobody writes postings directly
select tests.as_user('66666666-0000-4000-8000-0000000000a1');
select throws_ok($$update public.xero_postings set state = 'done' where invoice_id = '66666666-0000-4000-8000-0000000000f1'$$, '42501', null,
  'admin: mark a posting done directly -> REFUSED');
select throws_ok($$insert into public.xero_postings (invoice_id, tenant_id) values ('66666666-0000-4000-8000-0000000000f2', '66666666-0000-4000-8000-000000000001')$$, '42501', null,
  'admin: create a posting directly -> REFUSED');
select throws_ok($$delete from public.xero_postings$$, '42501', null, 'admin: delete postings -> REFUSED');
select throws_ok($$update public.invoices set post_requested_at = now() where id = '66666666-0000-4000-8000-0000000000f2'$$, '42501', null,
  'admin: request posting by a direct update -> REFUSED');

-- ================================================================== a failed invoice is frozen
select throws_ok($$update public.invoices set gross = 99 where id = '66666666-0000-4000-8000-0000000000f1'$$, '42501', 'this invoice can no longer be changed',
  'admin: edit a failed invoice -> REFUSED');
select throws_ok($$update public.invoice_lines set nominal = '7400' where id = '66666666-0000-4000-8000-0000000000c1'$$, '42501', 'this invoice can no longer be changed',
  'admin: recode a line of a failed invoice -> REFUSED');
select throws_ok($$update public.invoices set status = 'approved' where id = '66666666-0000-4000-8000-0000000000f1'$$, '42501', null,
  'admin: set a failed invoice back to approved directly -> REFUSED');

-- ================================================================== retry
select tests.as_user('66666666-0000-4000-8000-0000000000a4');
select throws_ok($$select public.retry_posting('66666666-0000-4000-8000-0000000000f1')$$, '42501', 'You do not have permission to do this.', 'viewer: retry -> REFUSED');
select tests.as_user('66666666-0000-4000-8000-0000000000b1');
select throws_ok($$select public.retry_posting('66666666-0000-4000-8000-0000000000f1')$$, '42501', 'Invoice not found.', 'admin of another tenant: retry -> REFUSED (not found)');
select tests.as_user('66666666-0000-4000-8000-0000000000a3', 'aal1');
select throws_ok($$select public.retry_posting('66666666-0000-4000-8000-0000000000f1')$$, '42501', 'Two-step verification is required.', 'approver without two-step verification: retry -> REFUSED');
select tests.as_user('66666666-0000-4000-8000-0000000000a3');
select throws_ok($$select public.retry_posting('66666666-0000-4000-8000-0000000000f2')$$, '42501', 'Only an approved invoice whose posting failed can be retried.',
  'approver: retry an invoice that has not failed -> REFUSED');
select is(public.retry_posting('66666666-0000-4000-8000-0000000000f1'), 'queued', 'approver: retry a failed posting -> ALLOWED');
select ok((select status = 'approved' and error is null from public.invoices where id = '66666666-0000-4000-8000-0000000000f1'), '...the invoice is approved again');
select ok((select attempt = 2 and state = 'queued' and failure_code is null and failure_reason is null from public.xero_postings where invoice_id = '66666666-0000-4000-8000-0000000000f1'),
  '...attempt 2, queued, with the old reason cleared');
select is(public.posting_xero_message('66666666-0000-4000-8000-0000000000f1'), null, '...and Xero''s old message cleared');
select is((select count(*) from public.invoice_events where invoice_id = '66666666-0000-4000-8000-0000000000f1' and event_type = 'invoice.posting_retried'), 1::bigint,
  '...and the retry is in the audit trail');
select throws_ok($$select public.retry_posting('66666666-0000-4000-8000-0000000000f1')$$, '42501', 'Only an approved invoice whose posting failed can be retried.',
  'approver: retry again while it is queued -> REFUSED');
reset role;
select is((select count(*) from public.jobs where type = 'invoice.post' and idempotency_key = 'invoice.post:66666666-0000-4000-8000-0000000000f1:2'), 1::bigint,
  'the retry queues attempt 2');

-- ================================================================== send back from failed, correct, approve again
update public.invoices set status = 'failed' where id = '66666666-0000-4000-8000-0000000000f1';
update public.xero_postings set state = 'failed', failure_code = 'account_archived' where invoice_id = '66666666-0000-4000-8000-0000000000f1';
set local role authenticated;
select tests.as_user('66666666-0000-4000-8000-0000000000a3');
select throws_ok($$select public.send_back_to_review('66666666-0000-4000-8000-0000000000f1', '')$$, '22023', 'Add a comment saying what needs reviewing.',
  'approver: send back a failed invoice without a comment -> REFUSED');
select is(public.send_back_to_review('66666666-0000-4000-8000-0000000000f1', 'Code 5010 archived in Xero; recode'), 'needs_review',
  'approver: send back a failed invoice with a comment -> ALLOWED');
select ok((select status = 'needs_review' and approver_id is null and approved_at is null and post_requested_at is null from public.invoices where id = '66666666-0000-4000-8000-0000000000f1'),
  '...the approval and the posting request are cleared');
select is(tests.rows_updated($$update public.invoice_lines set nominal = '7400' where id = '66666666-0000-4000-8000-0000000000c1'$$), 1::bigint,
  '...and the invoice can be corrected');

reset role;
update public.invoices set status = 'ready' where id = '66666666-0000-4000-8000-0000000000f1'; -- the checks run again
set local role authenticated;
select tests.as_user('66666666-0000-4000-8000-0000000000a2');
select lives_ok($$select public.approve_invoice('66666666-0000-4000-8000-0000000000f1', null, true)$$, 'another approver approves the corrected invoice and posts -> ALLOWED');
select ok((select attempt = 3 and state = 'queued' and failure_code is null from public.xero_postings where invoice_id = '66666666-0000-4000-8000-0000000000f1'),
  '...the posting moves on to attempt 3, keeping the same row');
reset role;
select is((select count(*) from public.jobs where type = 'invoice.post' and idempotency_key = 'invoice.post:66666666-0000-4000-8000-0000000000f1:3'), 1::bigint,
  '...and attempt 3 is queued');

select * from finish();
rollback;
