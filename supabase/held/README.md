# Held migrations

Migrations written and tested but deliberately kept out of `supabase/migrations/`, so `npm run db:push` cannot
apply them before their turn. The Supabase CLI only reads `supabase/migrations/`.

Nothing is held now. `20261220000048_module_enforcement.sql` (module entitlements, enforcement) was held here until
0046 and 0047 were applied and the code deployed, and was moved back on 10 December 2026 (release checklist step 12).

While a migration is held, a local `supabase db reset` does not apply it, so the database tests that depend on it
(310's count of wrapped functions, and 320) fail locally until it is put back. Locally, apply it by hand with
`npx supabase migration up --local` after putting it back.
