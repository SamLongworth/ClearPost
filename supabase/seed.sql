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
-- Users: admin@, approver@, viewer@ hartley-webb.example.test, and admin@other-co.example.test.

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
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000002', 'admin');

insert into public.module_entitlements (tenant_id, module_key, status) values
  ('00000000-0000-4000-8000-000000000001', 'ap', 'active'),
  ('00000000-0000-4000-8000-000000000002', 'ap', 'active');

insert into public.connections (id, tenant_id, provider, external_org_id, external_org_name, scopes, status, last_synced_at) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'xero',
   'demo-org-0001', 'Hartley & Webb Ltd', '{}', 'connected', now() - interval '12 minutes'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-000000000001', 'mailbox',
   null, 'invoices@hartley-webb.example.test', '{}', 'connected', null),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-000000000002', 'xero',
   'demo-org-0002', 'Other Co Ltd', '{}', 'connected', now() - interval '3 hours');

-- Placeholder text, not a real token. Real tokens are encrypted by the app before insert.
insert into public.connection_secrets (connection_id, tenant_id, encrypted_tokens) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'seed-placeholder-not-a-token'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-000000000002', 'seed-placeholder-not-a-token');

-- Hartley & Webb invoices (the nine rows in the approved review-queue design).
insert into public.invoices (
  id, tenant_id, source, received_at, doc_type, status, supplier_name_raw, invoice_number,
  invoice_date, due_date, net, vat, gross, nominal_suggested, confidence, checks, approver_id
) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-28 16:02:31+00', 'invoice', 'ready',
   'Brightwell Packaging Ltd', 'BP-20481', '2026-11-28', '2026-12-28', 1240.00, 248.00, 1488.00, '5010', 98,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","bank":"pass"}', null),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-28 14:41:09+00', 'invoice', 'ready',
   'Calder Valley Energy', 'CVE-77310', '2026-11-28', '2026-12-12', 862.40, 43.12, 905.52, '7200', 96,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","bank":"pass"}', null),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'upload', '2026-11-27 17:15:48+00', 'invoice', 'ready',
   'Marlowe Office Supplies', 'MO-5521', '2026-11-27', '2026-12-27', 214.90, 42.98, 257.88, '7500', 91,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","bank":"pass"}', null),
  ('10000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-27 09:12:04+00', 'invoice', 'flagged',
   'Ashgrove Facilities Management', 'AFM-0198', '2026-11-27', '2026-12-11', 3600.00, 720.00, 4320.00, '7300', 74,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","bank":"fail"}', null),
  ('10000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-26 12:30:22+00', 'invoice', 'ready',
   'Tideway Software Ltd', 'TS-90214', '2026-11-26', '2026-12-26', 480.00, 96.00, 576.00, '7600', 97,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","bank":"pass"}', null),
  ('10000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-26 10:05:57+00', 'invoice', 'needs_review',
   'Pennine Print & Design', 'PPD-3317', '2026-11-26', '2026-12-26', 725.00, 145.00, 870.00, '7510', 68,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","coding":"warn"}', null),
  ('10000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-25 15:48:13+00', 'invoice', 'flagged',
   'Brightwell Packaging Ltd', 'BP-20476', '2026-11-25', '2026-12-25', 1240.00, 248.00, 1488.00, '5010', 99,
   '{"duplicate":"fail","supplier":"pass","totals":"pass","bank":"pass"}', null),
  ('10000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000001', 'email', '2026-11-25 09:27:40+00', 'invoice', 'needs_review',
   'Lowther Insurance Brokers', 'LIB-4402', '2026-11-25', '2026-12-09', 2115.60, 0.00, 2115.60, '7700', 93,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","vat":"warn"}', null),
  ('10000000-0000-4000-8000-000000000009', '00000000-0000-4000-8000-000000000001', 'upload', '2026-11-24 11:19:02+00', 'credit_note', 'needs_review',
   'Marlowe Office Supplies', 'CN-0312', '2026-11-24', null, -82.50, -16.50, -99.00, '7500', 90,
   '{"duplicate":"pass","supplier":"pass","totals":"pass","original":"warn"}', null);

-- One invoice for the other tenant, so isolation is visible in the UI and in tests.
insert into public.invoices (
  id, tenant_id, source, received_at, status, supplier_name_raw, invoice_number,
  invoice_date, due_date, net, vat, gross, nominal_suggested, confidence
) values
  ('10000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000002', 'upload', '2026-11-27 10:00:00+00', 'ready',
   'Northgate Couriers', 'NC-1001', '2026-11-27', '2026-12-27', 100.00, 20.00, 120.00, '7400', 95);

-- Activity shown on the client home screen.
insert into public.invoice_events (tenant_id, invoice_id, actor_type, actor_id, event_type, detail, created_at) values
  ('00000000-0000-4000-8000-000000000001', null, 'system', null, 'xero.sync_completed',
   '{"summary":"Synced suppliers and nominal codes from Xero"}', now() - interval '12 minutes'),
  ('00000000-0000-4000-8000-000000000001', null, 'user', '00000000-0000-4000-8000-0000000000a1', 'invoices.posted',
   '{"summary":"4 invoices posted to Xero as draft bills"}', '2026-11-28 16:20:00+00'),
  ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'system', null, 'invoice.held',
   '{"summary":"AFM-0198 held for review: bank details differ"}', '2026-11-27 09:13:00+00'),
  ('00000000-0000-4000-8000-000000000001', null, 'user', '00000000-0000-4000-8000-0000000000a1', 'coding_rule.updated',
   '{"summary":"Coding rule updated for Tideway Software Ltd"}', '2026-11-26 11:02:00+00'),
  ('00000000-0000-4000-8000-000000000002', null, 'system', null, 'xero.sync_completed',
   '{"summary":"Synced suppliers and nominal codes from Xero"}', now() - interval '3 hours');
