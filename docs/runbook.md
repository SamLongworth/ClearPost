# Runbook

Operational procedures. Setting up the environments is in `docs/deployment-checklist.md`.

## Releases

Clearpost has two deployed environments, each its own Vercel project and Supabase project:

- **staging:** fake data only.
- **production:** real clients, from the pilot.

Both deploy the `main` branch of this repository. A push to `main` deploys **both**, so a change reaches
staging and production at the same time. Migrations are never applied automatically: you push them yourself.

### The order, for every release

1. **Locally:** every suite passes (`npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int`,
   `npm run db:test`, `npm run test:e2e`), and the change is committed.
2. **If it has migrations, push them to staging first.**
   ```
   npx supabase link --project-ref <staging ref>
   npm run db:push
   ```
   - Read the dry run before confirming.
   - Every migration must work with **both** the old and the new code. Add before you use; remove only once
     no deployed code uses it. The old code keeps running until the deploy finishes.
3. **Push to `main`.** Both projects build.
   - Each build runs the deployment guard first. A refused build changes nothing: the previous deployment stays
     live.
4. **Check staging:**
   - `<staging>/api/health` returns `{"status":"ok"}`;
   - sign in;
   - the screens the change touched work.
5. **If it has migrations, push them to production** (after the staging check):
   ```
   npx supabase link --project-ref <production ref>
   npm run db:push
   ```
6. **Check production:** `/api/health`, and sign in.

To stop production picking up a push before staging is checked, turn off automatic production deploys in the
production project (**Settings > Git**). Then promote the staging-checked commit by hand with **Deployments >
Promote**.

### Rolling back

- **Code:** in the Vercel project, open **Deployments**, choose the last good deployment, and use **Instant
  Rollback** (or **Promote to Production**). It takes seconds, and needs no build.
- **A migration:** there is no automatic down-migration.
  1. Write a new migration that reverses it, test it locally (`supabase db reset`), and push it as in step 2.
  2. Because migrations are written to work with both the old and new code (step 2), rolling back the code
     alone is normally enough while the fix is prepared.
- **Data (production only):**
  - 🔴 Supabase Pro keeps daily backups for 7 days. Restoring one replaces the **whole** database with that
    day's copy.
  - 🔴 Point-in-time recovery, if enabled, restores to any second in its window.
  - Either way, tell the affected clients what changed between the backup and the restore.

### If a deploy is refused

The build log says `DEPLOY REFUSED` and lists the settings to fix, **by name only**. Fix them in that
project's **Settings > Environment Variables**, then **Redeploy**. A running server whose settings later
become invalid refuses to start: its log lists the same names, prefixed `[config]`.

### Settings that only an operator changes

- **Live posting to a real Xero organisation**, per tenant:
  `npm run operator:live-posting -- --tenant <slug> --status|--on|--off --operator "<name>" --reason "<why>"`.
  - It needs that environment's Supabase URL and secret key in your terminal's environment, never in a file
    in the repository.
  - It only has effect in production.
- **File retention:** `RETENTION_MODE` (`dry-run`, then `delete`), in the production project's variables.
