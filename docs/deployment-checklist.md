# Deployment checklist: staging now, production later

Everything here is done by you, in each service's dashboard. **Nothing secret is written in this file or in
chat:** you create every secret fresh, paste it straight into Vercel, and keep it only in your password
manager. Where you need to run a command, it runs in your own terminal.

Checked against each service's documentation on 2026-12-02. Plans and screens change, so if a setting is
not where this says, look for it by name.

**Legend**
- 🟢 **Free plan:** works on the free plans (Vercel Hobby, Supabase Free, Xero Starter).
- 🔴 **[PAID]:** needs a paid plan. Every 🔴 item is for **production**, and is done when a pilot client's
  real data goes in.

**Order:** do Part 0, then Parts 1 to 4 (all staging), then Part 5 (the smoke test). Do Part 6 (production)
only when you decide to upgrade.

---

## Part 0. Before you start

1. **Turn on two-step verification** on every account you will use: GitHub, Vercel, Supabase, the Xero
   developer portal, the Anthropic Console, and your password manager.
2. **Choose the staging address.**
   - The simplest is the address Vercel gives the staging project, e.g. `https://clearpost-staging.vercel.app`.
     You will see it after Part 3, step 2.
   - Or use a subdomain you own, e.g. `https://staging.<your-domain>`. That needs a DNS record.
   - Write the address down: it is **APP_BASE_URL** below. It must be `https`, with no path.
   - Preview deployments get a new address each time, so the Xero connection only works on this one.
3. **Do not reuse the hosted Supabase project you already have.** Staging must contain only fake data, so it
   gets a new, empty project (Part 1).
4. **The free plans have limits you will notice on staging:**
   - **Vercel Hobby:** the background worker runs **once a day**, at some point within the hour it is set for.
     Uploading an invoice and connecting Xero still start work straight away, as they do now. For anything
     else, use **Run** on the Cron Jobs page (Part 5).
   - **Supabase Free:** a project is **paused after 7 days without activity** (the daily worker should keep it
     active, but restore it from the dashboard if it pauses). There are **no backups**, which is acceptable for
     fake data only.

---

## Part 1. Supabase: the staging project 🟢

Use a **separate Supabase organisation** for staging, e.g. "Clearpost Staging", on the **Free** plan. Later,
production goes in its own organisation, upgraded to Pro. Billing is per organisation, so this keeps
staging free once production is paid.

1. **New project.**
   - Name: `clearpost-staging`.
   - Region: **West Europe (London)**, `eu-west-2`. The region cannot be changed later.
   - Database password: generate a long one in your password manager. You need it in step 7.
2. **Authentication > Sign In / Providers.**
   - **Allow new users to sign up: OFF.** People are only ever invited.
   - **Allow anonymous sign-ins: OFF.**
   - **Allow manual linking: OFF.**
   - **Email provider: ON**, with **Confirm email: ON**.
   - **Secure email change: ON.**
3. **Authentication > Sign In / Providers > Email**, the password settings.
   - **Minimum password length: 12.**
   - **Prevent use of leaked passwords:** leave OFF on staging. 🔴 **[PAID]** It is Pro only; turn it on in
     production.
4. **Authentication > Multi-Factor.**
   - **TOTP (authenticator app): enabled** for both enrolment and verification. This is the default.
   - Phone MFA: OFF. (It is a paid add-on, and not used.)
   - Maximum factors per user: leave the default.
5. **Authentication > URL Configuration.**
   - **Site URL:** your staging APP_BASE_URL.
   - **Redirect URLs:** add exactly two:
     - `<APP_BASE_URL>/auth/callback`
     - `<APP_BASE_URL>/auth/accept`
   - Remove anything else, including any `localhost` address.
6. **Authentication > Emails / SMTP.** Leave them as they are for now.
   - Clearpost sends its own invitation emails, and until stage D they go to the outbox.
   - The built-in Supabase sender only sends 2 emails an hour, to your own team. Custom SMTP (free) is set up
     in stage D.
   - **Email OTP expiry: 3600 seconds or less.** This also sets how long invitation links stay valid.
7. **Authentication > Sessions.**
   - Refresh token rotation: **ON** (the default).
   - Reuse interval: **10 seconds**.
   - 🔴 **[PAID]** Time-box and inactivity timeouts are Pro only. Consider them for production.
8. **Database > Settings.**
   - **SSL enforcement: ON.**
   - **Network restrictions:** leave open. Vercel's addresses are not fixed, so restricting them would cut off
     the app. Database access still needs the password.
9. **Apply the migrations**, in your own terminal from the project folder:
   ```
   npx supabase login
   npx supabase link --project-ref <staging project ref>
   npm run db:push
   ```
   - `db:push` shows the migration list, then a dry run, then asks you to confirm the real push.
   - **Never run `supabase/seed.sql` against a hosted project.** It holds development users. `db push` does
     not run it.
   - Afterwards, `npx supabase link` back to your usual project if you use one.
10. **Advisors.** Open **Advisors > Security Advisor** and **Performance Advisor**. Send me anything they
    list; I'll fix it in a migration.
11. **Keys.** Open **Project Settings > API Keys** and paste each value straight into Vercel (Part 3):
    - **Project URL** (`https://<ref>.supabase.co`) → `NEXT_PUBLIC_SUPABASE_URL`.
    - **Publishable key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
    - **Secret key** → `SUPABASE_SERVICE_ROLE_KEY`.

    The publishable and secret keys are the current defaults. Clearpost has only been tested with the legacy
    `anon` and `service_role` keys, so if sign-in fails in Part 5, switch to the legacy keys (on the same page)
    and tell me.
12. **The first staging user**, which is you, as admin of a fake organisation.
    - **Authentication > Users > Add user > Create new user**: your email, a password from your password
      manager, and **Auto Confirm User** ticked.
    - Then run this in the **SQL Editor**. Replace the email. Nothing secret is in it.
      ```sql
      with t as (
        insert into public.tenants (name, slug) values ('Staging Test Ltd (fake)', 'staging-test') returning id
      )
      insert into public.memberships (user_id, tenant_id, role)
      select u.id, t.id, 'admin' from auth.users u, t where u.email = 'you@example.com';
      ```

---

## Part 2. Anthropic: the staging and production workspaces 🟢

Each environment gets its **own workspace and key**, so each has its own spend limit and you can switch one
off without touching the other. **Never use the Default workspace.** It cannot have a spend limit.

1. **Console > Settings > Workspaces > Create workspace:** `clearpost-staging`.
   - **Spend limit:** USD 20 a month. The deploy guard refuses a staging `AI_SPEND_CAP_USD` above 50.
   - **Data residency:** leave inference at the default, **Global**.
     - Anthropic offers only "global" and "us"; there is no UK or EU option.
     - "us" costs 1.1×.
     - The workspace's data location is fixed when the workspace is created.
2. **API Keys > Create key**, in the `clearpost-staging` workspace. Name it `vercel-staging`.
   - Copy it straight into Vercel as `ANTHROPIC_API_KEY` (Part 3). Don't save it anywhere else.
   - If the Console offers an expiry date, choose 12 months and note when to renew it.
3. **The production workspace**, which you can create now and give a key later (Part 6):
   - Name: `clearpost-production`.
   - **Spend limit:** set it a little above the production `AI_SPEND_CAP_USD`, so Clearpost's own limit is
     reached first. For example, a limit of USD 250 with `AI_SPEND_CAP_USD=200`.
4. **Data retention.** API inputs and outputs are deleted within **30 days** by default.
   - Zero Data Retention is only by agreement with Anthropic's sales team, and isn't needed for the pilot.
   - Record the 30-day position in `docs/compliance.md` section 3, next to the processor list.
5. **Usage tier.** A new organisation starts on a low tier and moves up with use.
   - The staging volume is tiny.
   - Check **Settings > Limits** before the pilot. Use **Request tier increase** if the pilot's monthly volume
     could reach the tier's cap.

---

## Part 3. Vercel: the staging project 🟢

1. **Account:** Hobby (free).
2. **Add New > Project.** Import this GitHub repository, and name the project `clearpost-staging`.
   - Framework: **Next.js**.
   - **Leave Build Command, Output Directory and Install Command on their defaults.** `vercel.ts` in the
     repository sets the build command, which runs the deployment guard first. A dashboard override would skip
     the guard.
   - **Before the first deploy**, add the environment variables in step 3. Without them, the first build is
     refused by the guard, which is expected.
3. **Settings > Environment Variables.** For staging, set every variable for **both Production and
   Preview**. Mark secrets **Sensitive** where Vercel offers it.

   | Variable | Staging value | Where it comes from |
   |---|---|---|
   | `CLEARPOST_ENV` | `staging` | type it |
   | `CLEARPOST_PRODUCTION_SUPABASE_REF` | `not-created` for now | When the production project exists (Part 6, step 1), change it to that project's 20-character ref. Staging then refuses to deploy if it ever points at production. |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<staging ref>.supabase.co` | Part 1, step 11 |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publishable key | Part 1, step 11 |
   | `SUPABASE_SERVICE_ROLE_KEY` 🔒 | secret key | Part 1, step 11 |
   | `APP_BASE_URL` | your staging address, e.g. `https://clearpost-staging.vercel.app` | Part 0, step 2 |
   | `ENCRYPTION_KEYS` 🔒 | `1:` followed by a new 32-byte key | generate (below) |
   | `ENCRYPTION_KEY_CURRENT` | `1` | type it |
   | `BANK_HASH_KEY` 🔒 | a new 32-byte key | generate (below) |
   | `CRON_SECRET` 🔒 | a new random string | generate (below) |
   | `XERO_CLIENT_ID` | the staging Xero app's client id | Part 4 |
   | `XERO_CLIENT_SECRET` 🔒 | the staging Xero app's secret | Part 4 |
   | `XERO_REDIRECT_URI` | `<APP_BASE_URL>/api/xero/callback` | type it |
   | `XERO_USE_PKCE` | `false` | type it |
   | `XERO_MAX_CONNECTIONS` | `5` | the Xero Starter limit |
   | `XERO_POSTING_ENABLED` | `true` | demo companies only on staging, enforced in code |
   | `AI_PROVIDER` | `live` | type it |
   | `ANTHROPIC_API_KEY` 🔒 | the staging workspace key | Part 2, step 2 |
   | `AI_SPEND_CAP_USD` | `20` | at most 50 on staging |
   | `AI_TENANT_SPEND_CAP_USD` | `5` | at most `AI_SPEND_CAP_USD` |
   | `USD_GBP_RATE` | `0.79` (today's rate) | type it |
   | `EMAIL_TRANSPORT` | `outbox` | until stage D |
   | `RETENTION_MODE` | `dry-run` | type it |
   | `SENTRY_DSN` | optional on staging: your EU DSN, ending `.de.sentry.io` | Sentry |
   | `CLEARPOST_PLAN` | `free` | type it |
   | `CLEARPOST_WORKER_SCHEDULE` | leave **unset**: once a day at 06:00 UTC | or another once-a-day time, e.g. `30 7 * * *` |

   **Generating the secrets.** Run each command in your own terminal, and paste the output straight into
   Vercel. Use a fresh output for each secret, and never reuse a development value.
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   - For `ENCRYPTION_KEYS`, type `1:` and then the output.
   - `BANK_HASH_KEY` and `CRON_SECRET` each get their own output.

   **Not set on a deployment:** `AI_FIXTURE_INDEX`, `XERO_ALLOW_LIVE_POSTING`, and anything else from your
   `.env.local`. The guard refuses the first two.
4. **Deploy.** Use **Deployments > Redeploy**, or push to `main`.
   - The build log starts with `deploy guard:`. If anything is missing, it says **DEPLOY REFUSED** and lists
     the variable names to fix. Nothing goes live.
5. **After the first successful deploy, check:**
   - **Settings > Functions > Function Region: London (lhr1)**. Vercel's docs don't say whether Hobby can
     choose lhr1. If the deploy fails on the region, tell me.
   - **Settings > Cron Jobs**: `/api/worker` at `0 6 * * *`. If no cron job is listed, tell me: Vercel may need
     its own configuration package to read `vercel.ts`.
6. **Settings > Deployment Protection:** **Standard Protection**, which protects previews and is included on
   Hobby. Leave the staging address itself public: it has Clearpost's own sign-in, and the Xero redirect and
   the cron must reach it.
7. **Settings > Git:** production branch `main`. Preview deployments also use the staging database and
   settings, as set in step 3.

---

## Part 4. Xero: the staging and production apps 🟢

Each environment has its **own Xero app**, so the development, staging and production connections never
count against each other. Keep your existing development app (with `http://localhost:3000/...`) for your
computer only.

1. **developer.xero.com > My Apps > New app**, for staging.
   - **App name:** `Clearpost Staging`.
   - **Integration type: Web app.**
   - **Company or application URL:** your staging APP_BASE_URL.
   - **Redirect URI:** `<APP_BASE_URL>/api/xero/callback`.
     - It must be https and match exactly, character for character, with no trailing slash.
   - **Plan: Starter** (free): up to 5 connected organisations, 1,000 API calls per organisation per day.
2. **Configuration > Generate a secret.** It is shown once: paste it straight into Vercel as
   `XERO_CLIENT_SECRET`. The client id goes in `XERO_CLIENT_ID`.
3. **Scopes:** nothing to set. Clearpost asks for the granular scopes when connecting (`accounting.invoices`,
   `accounting.attachments`, `accounting.contacts.read`, `accounting.settings.read`, `offline_access`).
4. **Staging connects to the Demo Company only.** Clearpost now refuses any other organisation on staging,
   checked with Xero at connection time.
5. **The production app.** Create it now, or with Part 6.
   - App name: `Clearpost`.
   - Redirect URI: `<production APP_BASE_URL>/api/xero/callback`.
   - **Plan:**
     - **Starter** covers up to 5 client organisations and 1,000 calls per organisation per day.
     - 🔴 **[PAID: Xero Core, AUD 35/month]** for more than 5 organisations, or if a client's daily volume
       could exceed 1,000 calls. Core gives 50 organisations and 5,000 calls a day. Set
       `XERO_MAX_CONNECTIONS` to at most the plan's limit.
   - **Never add a staging or localhost redirect to the production app**, or the production one to any other
     app.

---

## Part 5. The staging smoke test (fake data only)

1. Open `<APP_BASE_URL>/api/health`. It should return `{"status":"ok"}`.
2. Open the staging site. Check:
   - the amber **"Staging: fake data only"** bar shows at the top;
   - you can sign in;
   - you are asked to enrol in two-step verification, and enrolment works.
3. **Connect Xero** with the **Demo Company (UK)** only.
   - Expected: it connects, and the first sync runs.
   - Optional check: try to connect a real organisation. It is refused with "only a Xero demo company can be
     connected", and nothing is stored.
4. **Upload** a synthetic invoice: one of the generated test PDFs in `evals/fixtures/` on your computer
   (made by `npm run eval:generate`). **Never a real one.**
   - It is read, checked, and appears in the queue.
5. In Vercel, open **Settings > Cron Jobs > Run** next to `/api/worker`, to run the worker once now.
6. Approve the invoice, and check the draft bill appears in the Demo Company.
7. Check the security headers. In the browser's developer tools, under Network, open the page request. You
   should see `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options` and
   `X-Content-Type-Options`.

---

## Part 6. Production (later: when a pilot client's real data goes in)

Everything in Parts 1 to 4, with these differences.

1. **Supabase production.**
   - Use its own organisation, e.g. "Clearpost", and **upgrade it to Pro** 🔴 **[PAID]** before any real data.
     Pro gives no pausing, daily backups kept 7 days, 7-day logs, leaked-password protection and organisation
     MFA enforcement.
   - Project `clearpost-production`, in **West Europe (London)**, `eu-west-2`.
   - All of Part 1, plus:
     - 🔴 **Prevent use of leaked passwords: ON.**
     - 🔴 **Organization settings > Require MFA** for every member.
     - Add a second Owner, someone you trust, so you are not the only person with access.
     - 🔴 Optional: **Point-in-time recovery** (add-on, about USD 100 a month for 7 days). Worth it once real
       invoices are posted daily.
     - Custom SMTP for authentication emails, when stage D is done.
   - **Its project ref is `CLEARPOST_PRODUCTION_SUPABASE_REF`.** Set it in **both** Vercel projects, replacing staging's `not-created`.
   - Supabase Free allows 2 active projects in total across your organisations, so check how many you have
     before creating it.
2. **Vercel production.**
   - Upgrade to **Pro** 🔴 **[PAID]**. That is needed for the worker every 10 minutes, and for minute-accurate
     timing.
   - Create a **second project from the same repository**: `clearpost-production`.
   - **Set its variables for the Production environment only.** Leave Preview empty: any preview build in the
     production project is then refused by the guard, so a preview can never use production settings.
   - The values that differ from staging:

     | Variable | Production value |
     |---|---|
     | `CLEARPOST_ENV` | `production` |
     | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` 🔒 | the production project's |
     | `APP_BASE_URL`, `XERO_REDIRECT_URI` | your production domain, e.g. `https://app.<your-domain>` |
     | `ENCRYPTION_KEYS` 🔒, `BANK_HASH_KEY` 🔒, `CRON_SECRET` 🔒 | **new** values, never staging's or development's |
     | `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET` 🔒 | the production Xero app's |
     | `ANTHROPIC_API_KEY` 🔒 | a key in the `clearpost-production` workspace |
     | `AI_SPEND_CAP_USD` / `AI_TENANT_SPEND_CAP_USD` | e.g. `200` / `50` |
     | `XERO_POSTING_ENABLED` | `true` when the gate is passed; live posting is still per tenant, by you (`npm run operator:live-posting`) |
     | `RETENTION_MODE` | `dry-run` first; `delete` once you have read a dry-run report. The guard requires one of the two. |
     | `SENTRY_DSN` | **required** in production: your EU DSN |
     | 🔴 `CLEARPOST_PLAN` | `paid`, only after upgrading Vercel **and** Supabase |
     | 🔴 `CLEARPOST_WORKER_SCHEDULE` | `*/10 * * * *` (needs Vercel Pro; the guard requires exactly this in production) |
   - **Domains:** add your domain and follow Vercel's DNS steps.
   - **Deployment Protection:** Standard.
3. **Xero production app:** see Part 4, step 5.
4. **Anthropic:** create a key in `clearpost-production` (Part 2, step 3).
5. **Migrations:** `npx supabase link --project-ref <production ref>`, then `npm run db:push`. Never run the
   seed. Then check both Advisors.
6. **The release order** for every change: see `docs/runbook.md`, "Releases".

**The deployment guard refuses production unless:**
- `CLEARPOST_PLAN=paid`;
- `CLEARPOST_WORKER_SCHEDULE` is `*/10 * * * *`;
- `SENTRY_DSN` and `RETENTION_MODE` are set;
- the Supabase project is the one named in `CLEARPOST_PRODUCTION_SUPABASE_REF`;
- it is the production deployment, never a preview.
