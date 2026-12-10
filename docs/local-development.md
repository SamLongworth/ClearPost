# Local development

## Prerequisites

Node 24, npm, Docker Desktop.

## First run

```powershell
npm install
npx supabase start
npx supabase db reset
```

Copy `.env.example` to `.env.local`. For the local stack the values are the public default keys printed by `npx supabase status -o env` (`ANON_KEY` and `SERVICE_ROLE_KEY`). Never put real keys in a file that is committed. `.env*` is git-ignored.

Clearpost uses its own port block (545xx) so it can run beside other local Supabase projects: API `54521`, database `54522`, Studio `54523`, mail `54524`. Change them in `supabase/config.jsonc` if they clash.

```powershell
npm run dev
```

## Seeded sample users

All use the dev-only password in `supabase/seed.sql`. They exist only in local databases.

| Email | Tenant | Role |
| --- | --- | --- |
| admin@hartley-webb.example.test | Hartley & Webb Ltd | admin (must enrol an authenticator app on first sign-in) |
| approver@hartley-webb.example.test | Hartley & Webb Ltd | approver |
| viewer@hartley-webb.example.test | Hartley & Webb Ltd | viewer |
| admin@other-co.example.test | Other Co Ltd | admin (a second tenant, to prove isolation) |

Both tenants are marked `is_sample`, which shows the "Sample data" marker in the header.

## Seed safety

`supabase/seed.sql` refuses to run unless the database reports the published local JWT secret. A hosted project never does, so `supabase db push --include-seed` against a real project aborts without changing anything.

## Tests

```powershell
npm run typecheck
npm run lint
npm test            # Vitest unit tests
npm run db:test     # pgTAP: RLS, MFA and audit-log tests against the local database
npm run test:int    # sync, tokens and jobs against the local database, Xero mocked
```

New migrations are written locally and tested with `npx supabase db reset`. The founder pushes them to the hosted project (`supabase db push --dry-run`, then the real push). Never push from a development session.

The database tests are a build gate. They prove that one tenant cannot read or write another's rows on every table, that role limits hold, that `invoice_events` cannot be altered, and that `connection_secrets` cannot be reached by any client role.

## Sign-up and passwords

Self sign-up is switched off (`enable_signup = false`). Operators create users and memberships in the database. Passwords must be at least 12 characters. TOTP is enabled; admins are sent to enrol before they can reach the app.

## If the local API hangs

After `supabase db reset` (or any restart of the database containers) the local gateway can keep stale addresses, so sign-in and the REST API hang while storage still answers. Restart this project's gateway:

```powershell
docker restart supabase_kong_clearpost
```

It only restarts Clearpost's own container; other Supabase projects on the machine are untouched.
