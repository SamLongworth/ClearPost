# Staging: the short version

What to do now, in order. Each step links to the detail in `docs/deployment-checklist.md`, if you need it.
Nothing here costs money.

1. **Supabase**, in your existing project:
   - **Settings:** sign-ups OFF, minimum password 12, TOTP ON, SSL enforcement ON. Set the Site URL and
     Redirect URLs to your staging address. *(Detail: Part 1, steps 2–8.)*
   - **Migrations**, in your terminal: `npx supabase link --project-ref <ref>`, then `npm run db:push`.
   - **SQL Editor:**
     - lock out the test accounts: `update auth.users set encrypted_password = null, banned_until = '2999-01-01' where email like '%example.test';`
     - make yourself admin of Hartley & Webb. *(Detail: Part 1, step 13.)*

2. **Anthropic:** create a workspace `clearpost-staging` with a **USD 20** monthly limit, and a key in it.

3. **Xero:** in your existing app, add the redirect URI `https://<staging address>/api/xero/callback`.

4. **Vercel:** import the repository, add the variables in the table (Part 3, step 3), and deploy.
   - Generate each secret in your terminal, with a fresh output each time:
     `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
   - If the build says **DEPLOY REFUSED**, it lists which variables to fix.

5. **Check:**
   - `https://<staging address>/api/health` shows `{"status":"ok"}`;
   - you can sign in;
   - reconnect the Xero Demo Company;
   - upload a fake PDF from `evals/fixtures/`.

6. **Tell me** whether Vercel shows the region as **London (lhr1)**, and a cron job for `/api/worker`.
