-- Sample data for local development and demos. Every figure and name is invented.
--
-- SAFETY: this file refuses to run against anything but the local Supabase stack.
-- The local stack uses the published default JWT secret; a hosted project never does.
do $guard$
declare
  v_secret text := current_setting('app.settings.jwt_secret', true);
begin
  if v_secret is distinct from 'super-secret-jwt-token-with-at-least-32-characters-long' then
    raise exception 'seed.sql refused: this does not look like the local Supabase database. Nothing was changed.';
  end if;
end
$guard$;

-- Dev-only password for every seeded user. These accounts exist only in local databases.
-- Users: admin@, approver@, viewer@, budget@ hartley-webb.example.test, and admin@other-co.example.test.
-- budget@ is a budget holder (department approval portal), in the Marketing department.

insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'admin@hartley-webb.example.test', crypt('clearpost-dev-only-1', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Sam Longworth"}', now(), now(),
   '', '', '', '', '', '', '', ''),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'approver@hartley-webb.example.test', crypt('clearpost-dev-only-1', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Rachel Haynes"}', now(), now(),
   '', '', '', '', '', '', '', ''),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'viewer@hartley-webb.example.test', crypt('clearpost-dev-only-1', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Priya Nair"}', now(), now(),
   '', '', '', '', '', '', '', ''),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'admin@other-co.example.test', crypt('clearpost-dev-only-1', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Tom Ellery"}', now(), now(),
   '', '', '', '', '', '', '', ''),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'budget@hartley-webb.example.test', crypt('clearpost-dev-only-1', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Jordan Ellis"}', now(), now(),
   '', '', '', '', '', '', '', '');

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       now(), now(), now()
from auth.users u
where u.email like '%@%.example.test';

insert into public.tenants (id, name, slug, is_sample) values
  ('00000000-0000-4000-8000-000000000001', 'Hartley & Webb Ltd', 'hartley-webb', true),
  ('00000000-0000-4000-8000-000000000002', 'Other Co Ltd', 'other-co', true);

insert into public.memberships (user_id, tenant_id, role) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', 'admin'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', 'approver'),
  ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-000000000001', 'viewer'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000002', 'admin'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'budget_holder');

insert into public.departments (id, tenant_id, name) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000001', 'Marketing');
insert into public.department_members (department_id, tenant_id, user_id) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1');

-- Modules are granted explicitly (migration 0047). The trail records the local seed as the operator.
select set_config('clearpost.operator', 'local seed (supabase/seed.sql)', true);
insert into public.module_entitlements (tenant_id, module_key, status) values
  ('00000000-0000-4000-8000-000000000001', 'ap', 'active'),
  ('00000000-0000-4000-8000-000000000002', 'ap', 'active');

-- No Xero connection is seeded: connect a Xero demo company through the app.
insert into public.connections (id, tenant_id, provider, external_org_id, external_org_name, scopes, status) values
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-000000000001', 'mailbox',
   null, 'invoices@hartley-webb.example.test', '{}', 'connected');

-- checks: four indicators (duplicate, supplier, totals, bank) plus a plain-English label.
-- The checks engine (Week 2) writes this same shape.
-- The same shape the checks engine writes (lib/checks/engine.ts): five checks, each with a reason.
create temporary table seed_checks (k text primary key, checks jsonb, reason text, coding_reason text) on commit drop;
insert into seed_checks values
  ('ok',     '{"results":[{"check":"duplicate","result":"pass","label":"","reason":"No earlier invoice from this supplier has the same number, or the same amount and date."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"pass","label":"","reason":"The bank details match the account on file for this supplier."},{"check":"sanity","result":"pass","label":"","reason":"The date, VAT rates and currency are plausible."}],"label":"5 of 5 passed"}', null, 'This supplier''s bills are usually coded to this account (12 of 12).'),
  ('bank',   '{"results":[{"check":"duplicate","result":"pass","label":"","reason":"No earlier invoice from this supplier has the same number, or the same amount and date."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"fail","label":"Bank details differ","reason":"The bank details differ from the account on file for this supplier. Confirm with the supplier by phone, using a number you already hold, before paying."},{"check":"sanity","result":"pass","label":"","reason":"The date, VAT rates and currency are plausible."}],"label":"Bank details differ"}', 'The bank details differ from the account on file for this supplier. Confirm with the supplier by phone, using a number you already hold, before paying.', 'This supplier''s bills are usually coded to this account (14 of 14).'),
  ('dup',    '{"results":[{"check":"duplicate","result":"fail","label":"Possible duplicate","reason":"An earlier invoice from this supplier has the same total and a date within 3 days."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"pass","label":"","reason":"The bank details match the account on file for this supplier."},{"check":"sanity","result":"pass","label":"","reason":"The date, VAT rates and currency are plausible."}],"label":"Matches BP-20481"}', 'An earlier invoice from this supplier has the same total and a date within 3 days.', 'This supplier''s bills are usually coded to this account (12 of 12).'),
  ('coding', '{"results":[{"check":"duplicate","result":"pass","label":"","reason":"No earlier invoice from this supplier has the same number, or the same amount and date."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"pass","label":"","reason":"The bank details match the account on file for this supplier."},{"check":"sanity","result":"pass","label":"","reason":"The date, VAT rates and currency are plausible."}],"label":"Coding unclear"}', 'The coding suggestion is below your confidence threshold. Confirm it.', 'This supplier''s bills have been coded to several accounts; this is the most common (3 of 5).'),
  ('vat',    '{"results":[{"check":"duplicate","result":"pass","label":"","reason":"No earlier invoice from this supplier has the same number, or the same amount and date."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"pass","label":"","reason":"The bank details match the account on file for this supplier."},{"check":"sanity","result":"warn","label":"Check details","reason":"No VAT is charged, but this supplier normally charges VAT."}],"label":"Confirm VAT exempt"}', 'No VAT is charged, but this supplier normally charges VAT.', 'This supplier''s bills are usually coded to this account (12 of 12).'),
  ('credit', '{"results":[{"check":"duplicate","result":"pass","label":"","reason":"No earlier invoice from this supplier has the same number, or the same amount and date."},{"check":"supplier","result":"pass","label":"","reason":"Matched to the supplier in Xero."},{"check":"totals","result":"pass","label":"","reason":"Net plus VAT equals the total, and the lines match."},{"check":"bank","result":"pass","label":"","reason":"The bank details match the account on file for this supplier."},{"check":"sanity","result":"warn","label":"Credit note","reason":"Credit note: confirm which invoice it relates to."}],"label":"Credit note, confirm original"}', 'Credit note: confirm which invoice it relates to.', 'This supplier''s bills are usually coded to this account (12 of 12).');

-- Open invoices, relative to today so the demo always looks current.
-- These are the nine rows of the approved review-queue design.
insert into public.invoices (
  id, tenant_id, source, received_at, doc_type, status, supplier_name_raw, invoice_number,
  invoice_date, due_date, net, vat, gross, nominal_suggested, confidence, checks, error, coding_reason, currency, checked_at
)
select v.id::uuid, '00000000-0000-4000-8000-000000000001', v.source::public.invoice_source,
       date_trunc('day', now()) - (v.days_ago || ' days')::interval + v.at::time,
       v.doc_type::public.doc_type, v.status::public.invoice_status, v.supplier, v.ref,
       (date_trunc('day', now()) - (v.days_ago || ' days')::interval)::date,
       case when v.due_in is null then null
            else (date_trunc('day', now()) - (v.days_ago || ' days')::interval + (v.due_in || ' days')::interval)::date end,
       v.net, v.vat, v.gross, v.code, v.conf, c.checks, c.reason, c.coding_reason, 'GBP',
       date_trunc('day', now()) - (v.days_ago || ' days')::interval + v.at::time + interval '1 minute'
from (values
  ('10000000-0000-4000-8000-000000000001', 'email',  3, '16:02:31', 'invoice',     'ready',        'Brightwell Packaging Ltd',      'BP-20481',  30, 1240.00, 248.00, 1488.00, '5010', 98, 'ok'),
  ('10000000-0000-4000-8000-000000000002', 'email',  3, '14:41:09', 'invoice',     'ready',        'Calder Valley Energy',          'CVE-77310',  9,  862.40,  43.12,  905.52, '7200', 96, 'ok'),
  ('10000000-0000-4000-8000-000000000003', 'upload', 4, '17:15:48', 'invoice',     'ready',        'Marlowe Office Supplies',       'MO-5521',   30,  214.90,  42.98,  257.88, '7500', 91, 'ok'),
  ('10000000-0000-4000-8000-000000000004', 'email',  4, '09:12:04', 'invoice',     'flagged',      'Ashgrove Facilities Management','AFM-0198',  10, 3600.00, 720.00, 4320.00, '7300', 74, 'bank'),
  ('10000000-0000-4000-8000-000000000005', 'email',  5, '12:30:22', 'invoice',     'ready',        'Tideway Software Ltd',          'TS-90214',  30,  480.00,  96.00,  576.00, '7600', 97, 'ok'),
  ('10000000-0000-4000-8000-000000000006', 'email',  5, '10:05:57', 'invoice',     'needs_review', 'Pennine Print & Design',        'PPD-3317',  30,  725.00, 145.00,  870.00, '7510', 68, 'coding'),
  ('10000000-0000-4000-8000-000000000007', 'email',  6, '15:48:13', 'invoice',     'flagged',      'Brightwell Packaging Ltd',      'BP-20476',  30, 1240.00, 248.00, 1488.00, '5010', 99, 'dup'),
  ('10000000-0000-4000-8000-000000000008', 'email',  6, '09:27:40', 'invoice',     'needs_review', 'Lowther Insurance Brokers',     'LIB-4402',  10, 2115.60,   0.00, 2115.60, '7700', 93, 'vat'),
  ('10000000-0000-4000-8000-000000000009', 'upload', 7, '11:19:02', 'credit_note', 'needs_review', 'Marlowe Office Supplies',       'CN-0312', null, -82.50, -16.50,  -99.00, '7500', 90, 'credit')
) as v(id, source, days_ago, at, doc_type, status, supplier, ref, due_in, net, vat, gross, code, conf, check_key)
join seed_checks c on c.k = v.check_key;

-- Invoices already posted to Xero this month and last month, for the KPIs and the Posted tab.
insert into public.invoices (
  tenant_id, source, received_at, doc_type, status, supplier_name_raw, invoice_number,
  invoice_date, due_date, net, vat, gross, nominal_suggested, confidence, checks,
  approver_id, approved_at, xero_invoice_id, posted_at, currency, checked_at
)
select '00000000-0000-4000-8000-000000000001', 'email',
       ts - interval '2 hours', 'invoice', 'posted', s.name, s.prefix || '-' || (30000 + g)::text,
       ts::date, (ts + interval '30 days')::date,
       s.net + g, round((s.net + g) * 0.2, 2), round((s.net + g) * 1.2, 2), s.code, 92 + (g % 7),
       (select checks from seed_checks where k = 'ok'),
       case when g % 3 = 0 then '00000000-0000-4000-8000-0000000000a2'::uuid else '00000000-0000-4000-8000-0000000000a1'::uuid end,
       ts, 'sample-' || g, ts + interval '5 minutes', 'GBP', ts - interval '119 minutes'
from generate_series(1, 36) as g
cross join lateral (select now() - ((g * 26) || ' hours')::interval as ts) t
cross join lateral (
  select * from (values
    (0, 'Brightwell Packaging Ltd', 'BP', 1180.00, '5010'),
    (1, 'Calder Valley Energy', 'CVE', 790.00, '7200'),
    (2, 'Marlowe Office Supplies', 'MO', 160.00, '7500'),
    (3, 'Tideway Software Ltd', 'TS', 480.00, '7600'),
    (4, 'Pennine Print & Design', 'PPD', 610.00, '7510'),
    (5, 'Northfield Fleet Services', 'NFS', 1425.00, '7300')
  ) as x(i, name, prefix, net, code) where x.i = g % 6
) s;

-- One invoice for the other tenant, so isolation is visible in the UI and in tests.
insert into public.invoices (
  id, tenant_id, source, received_at, status, supplier_name_raw, invoice_number,
  invoice_date, due_date, net, vat, gross, nominal_suggested, confidence, checks, currency, checked_at
) values
  ('10000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000002', 'upload', now() - interval '4 days', 'ready',
   'Northgate Couriers', 'NC-1001', (now() - interval '4 days')::date, (now() + interval '26 days')::date, 100.00, 20.00, 120.00, '7400', 95,
   (select checks from seed_checks where k = 'ok'), 'GBP', now() - interval '4 days');

-- Two posted invoices were edited before approval (feeds "Posted without edits").
insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail, created_at)
select tenant_id, id, 'user', '00000000-0000-4000-8000-0000000000a1', 'invoice.field_edited',
       '{"summary":"Nominal code changed before approval"}', approved_at - interval '1 minute'
from public.invoices
where tenant_id = '00000000-0000-4000-8000-000000000001' and status = 'posted'
order by posted_at desc
limit 2;

-- Activity shown on the client home screen.
insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail, created_at) values
  ('00000000-0000-4000-8000-000000000001', null, 'user', '00000000-0000-4000-8000-0000000000a1', 'invoices.posted',
   '{"summary":"4 invoices posted to Xero as draft bills"}', now() - interval '2 days 3 hours'),
  ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'system', null, 'invoice.held',
   '{"summary":"AFM-0198 held for review: bank details differ"}', date_trunc('day', now()) - interval '4 days' + time '09:13:00'),
  ('00000000-0000-4000-8000-000000000001', null, 'user', '00000000-0000-4000-8000-0000000000a1', 'coding_rule.updated',
   '{"summary":"Coding rule updated for Tideway Software Ltd"}', now() - interval '5 days 2 hours');
