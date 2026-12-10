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

4. **Vercel:** create the project first, then let a script add the settings.
   - On vercel.com: **Add New > Project**, import the repository, click **Deploy**. This first build is
     refused (**DEPLOY REFUSED**); that's expected. Note the project's address: that's your staging address.
   - In your terminal, in the project folder, run these one at a time. The first two sign you in and link the
     folder to the project:
     ```powershell
     npx vercel@68.6.0 login
     ```
     ```powershell
     npx vercel@68.6.0 link
     ```
     ```powershell
     npm run vercel:env:staging
     ```
   - The script asks for the staging address, then the Supabase, Anthropic and Xero values (hidden as you type
     or paste). It generates the three random secrets itself and never shows them. Nothing is sent until you
     type `yes`, and it never deploys.
   - Then in Vercel: **Deployments > ⋯ > Redeploy**. If it says **DEPLOY REFUSED**, send me the list of names.

5. **Check:**
   - `https://<staging address>/api/health` shows `{"status":"ok"}`;
   - you can sign in;
   - reconnect the Xero Demo Company;
   - upload a fake PDF from `evals/fixtures/`.

6. **Tell me** whether Vercel shows the region as **London (lhr1)**, and a cron job for `/api/worker`.
