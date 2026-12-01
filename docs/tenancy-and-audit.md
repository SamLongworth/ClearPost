# Tenancy, access and the audit log

Operator notes for what the database enforces. All of it is covered by `supabase/tests/database`.

## Who can do what (signed-in users)

| Table | admin | approver | viewer |
| --- | --- | --- | --- |
| tenants, module_entitlements, connections | read | read | read |
| memberships | read all in tenant | read own | read own |
| tenant_settings | read, update | read | read |
| invoices | read, insert, update | read, insert, update | read |
| invoice_events | read | read | read |
| connection_secrets | none | none | none |

- Users can never insert, update or delete tenants, memberships, entitlements or connections. The operator, or server code using the service role, does that.
- Nobody can delete invoices through the API.
- On invoices, `approver_id` can only be set to the signed-in user, and users cannot set `xero_invoice_id`, `posted_at` or `second_approver_id`. Posting is done by server code only.

## Audit log (`invoice_events`)

- Append-only. UPDATE, DELETE and TRUNCATE are blocked by a trigger (so even the table owner is refused) and are revoked from the service role.
- Signed-in users have SELECT only. They add events through `public.log_event(tenant, invoice, event_type, detail)`, a security definer function that takes the actor from `auth.uid()`. There is no actor argument, so an event cannot be recorded as another user. Only admins and approvers can call it.
- Server code (webhooks, workers) inserts system events directly with the service role.
- `created_at` uses `clock_timestamp()`, so it is accurate to the second and beyond.

## Connection tokens

Encrypted Xero tokens live in `connection_secrets`, apart from `connections`. RLS is on, there are no policies and no grants for `anon` or `authenticated`, so only the service role can read or write them. Encrypt before insert; the column holds ciphertext only.

## Adding a new table

1. Include `tenant_id`, enable RLS, write policies.
2. `alter default privileges` in migration 0008 removes automatic grants for `anon` and `authenticated`; grant back only what the policies use.
3. Add a pgTAP isolation test. Test 010 fails the build if a public table has RLS off or lacks `tenant_id`.

## Not enforced in the database yet

- Mandatory MFA for admins is enforced in the app (`lib/tenancy/context.ts`). The database trusts the session. A database-level `aal2` rule can be added if you want it as a second line.
