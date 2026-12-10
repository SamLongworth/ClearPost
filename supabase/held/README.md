# Held migrations

Migrations written and tested but deliberately kept out of `supabase/migrations/`, so `npm run db:push` cannot
apply them before their turn. The Supabase CLI only reads `supabase/migrations/`.

- `20261220000048_module_enforcement.sql`: module entitlements, part 2 (enforcement). Pushed only after 0046 and
  0047 are applied, the code is deployed, and the checks in `docs/module-entitlements.md` pass. To put it back:
  `git mv supabase/held/20261220000048_module_enforcement.sql supabase/migrations/`, commit, then `npm run db:push`
  (its dry run must list only this file).

While a migration is held, a local `supabase db reset` does not apply it, so the database tests that depend on it
(310's count of wrapped functions, and 320) fail locally until it is put back. Locally, apply it by hand with
`npx supabase migration up --local` after putting it back.
