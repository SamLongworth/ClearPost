# Deployment checklist: staging now, production later

**In a hurry? The six steps for staging are in `docs/staging-quickstart.md`.** This file is the full reference,
production included.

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
3. **Staging reuses what you already have** (decided 2026-12-04): your existing hosted Supabase project, which
   holds fake data only, and your existing Xero development app. Only production gets new ones, later.
4. **The free plans have limits you will notice on staging:**
   - **Vercel Hobby:** the background worker runs **once a day**, at some point within the hour it is set for.
     Uploading an invoice and connecting Xero still start work straight away, as they do now. For anything
     else, use **Run** on the Cron Jobs page (Part 5).
   - **Supabase Free:** a project is **paused after 7 days without activity** (the daily worker should keep it
     active, but restore it from the dashboard if it pauses). There are **no backups**, which is acceptable for
     fake data only.

---

## Part 1. Supabase: your existing project becomes staging 🟢

Your existing hosted project becomes staging. It stays on the **Free** plan. Production comes later, as a new
project in its **own** organisation, upgraded to Pro (Part 6). Billing is per organisation, so staging stays
free.

1. **Check the project.**
   - **Region:** shown under **Project Settings > General**. **West Europe (London)**, `eu-west-2`, is best.
     The region can't be changed, but for staging (fake data only) another region is acceptable; pages are
     just a little slower. Production must be London.
   - **Name:** optionally rename it to `clearpost-staging` under **Project Settings > General**, so it can't be
     mistaken for production later.
   - **Database password:** if you don't have it in your password manager, reset it under **Database >
     Settings**. You need it in step 9.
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
   npx supabase link --project-ref <this project's ref>
   npm run db:push
   ```
   - `db:push` shows the migration list, then a dry run, then asks you to confirm the real push.
   - This applies the migrations still waiting for this project (0022 to 0034, and any newer ones).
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
12. **Lock out the development accounts.** The seeded test users all share one password, which is written
    in this repository. On a site anyone can reach, anyone could sign in as them. Check for them in the
    **SQL Editor**:
    ```sql
    select email from auth.users where email like '%example.test';
    ```
    If any are listed, lock them out. Their fake data stays, so it can still be used for testing:
    ```sql
    update auth.users set encrypted_password = null, banned_until = '2999-01-01' where email like '%example.test';
    ```
13. **Your own staging account**, as admin of a fake organisation.
    - **Authentication > Users > Add user > Create new user**: your email, a password from your password
      manager, and **Auto Confirm User** ticked. Skip this if your account is already there.
    - If the fake **Hartley & Webb** organisation is there (`select slug from public.tenants;`), make
      yourself its admin. Replace the email; nothing secret is in it.
      ```sql
      insert into public.memberships (user_id, tenant_id, role)
      select u.id, t.id, 'admin' from auth.users u, public.tenants t
      where u.email = 'you@example.com' and t.slug = 'hartley-webb'
      on conflict do nothing;
      ```
    - If it isn't, create a fake organisation instead:
      ```sql
      with t as (
        insert into public.tenants (name, slug) values ('Staging Test Ltd (fake)', 'staging-test') returning id
      )
      insert into public.memberships (user_id, tenant_id, role)
      select u.id, t.id, 'admin' from auth.users u, t where u.email = 'you@example.com';
      ```
14. **Anything already encrypted in this project stays unreadable to staging.** Staging gets new encryption
    keys (Part 3), so it can't read Xero tokens or bank details stored earlier under other keys.
    - If a Xero connection is already there, disconnect and reconnect the Demo Company in the smoke test
      (Part 5).
    - Fake invoices checked earlier may show "bank details could not be read" warnings. That is expected, and
      only on old fake data.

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
2. **Add New > Project.** Import this GitHub repository, and name the project `clearpost-staging`. If you
   already have a Vercel project for Clearpost, use that instead: it becomes staging.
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
   | `XERO_CLIENT_ID` | your development Xero app's client id | Part 4 |
   | `XERO_CLIENT_SECRET` 🔒 | your development Xero app's secret | Part 4 |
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
   | `MARKETING_PUBLISHED` | `true` | type it: shows the marketing site at `/` with its "Staging, draft content" notice |
   | `MARKETING_LEAD_SECRET` 🔒 | a new random string | generate (below); without it the walkthrough form says it cannot send |
   | `NEXT_PUBLIC_SITE_URL` | the same as `APP_BASE_URL` | type it (canonical links; staging is never indexed anyway) |
   | `MARKETING_LIVE_INTAKE` | `false` | type it (optional on staging; `true` only once email intake is live) |
   | `MARKETING_ICO_REGISTERED` | `false` | type it (optional on staging) |
   | `MARKETING_PI_INSURANCE` | `false` | type it (optional on staging) |

   **Generating the secrets.** Run each command in your own terminal, and paste the output straight into
   Vercel. Use a fresh output for each secret, and never reuse a development value.
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   - For `ENCRYPTION_KEYS`, type `1:` and then the output.
   - `BANK_HASH_KEY`, `CRON_SECRET` and `MARKETING_LEAD_SECRET` each get their own output.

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

## Part 4. Xero: your development app serves staging too; production gets its own 🟢

Staging reuses your **existing development app**. Development and staging then share its Starter limit of
5 connected organisations, which is fine because both only ever connect the Demo Company. Production gets
its **own** app (step 5), so a client's connection never shares anything with development or staging.

1. **developer.xero.com > My Apps > your existing app > Configuration.**
   - **Add a redirect URI:** `<APP_BASE_URL>/api/xero/callback`. Keep the `http://localhost:3000/...` one: your
     computer still needs it.
     - It must be https and match exactly, character for character, with no trailing slash.
   - Leave the app type (Web app) and the plan (Starter) as they are.
2. **The same client id and secret as on your computer.** Copy them into Vercel as `XERO_CLIENT_ID` and
   `XERO_CLIENT_SECRET`, from your password manager or your own `.env.local`.
   - Don't generate a new secret: that could stop your computer's connection working until you update it
     there too.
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

1. Open `<APP_BASE_URL>/api/health`. It should return `{"status":"ok"}`. With `MARKETING_PUBLISHED=true` this
   also checks walkthrough requests can be stored; `"failed": ["marketing leads"]` means they cannot (the reason is
   in the logs, see `docs/leads.md`).
   - In Supabase, **Settings > API > Exposed schemas** stays `public` and `graphql_public`. Do **not** add
     `marketing`: the app reaches the leads table only through functions in `public` (`docs/leads.md`).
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
     | `MARKETING_PUBLISHED` | `true` to publish the marketing site, `false` for the holding page: **required** either way |
     | `MARKETING_LEAD_SECRET` 🔒 | **new**, 32+ random characters (generate as in Part 3) |
     | `NEXT_PUBLIC_SITE_URL` | the marketing site's https address, e.g. `https://www.<your-domain>` |
     | `POSTMARK_INBOUND_USER`, `POSTMARK_INBOUND_PASSWORD` 🔒, `INBOUND_EMAIL_DOMAIN` | **required** in production: a **new** webhook password (never staging's), and `in.<your-domain>` (Part 7) |
     | `MARKETING_LIVE_INTAKE`, `MARKETING_ICO_REGISTERED`, `MARKETING_PI_INSURANCE` | **each required**, `true` or `false`: `true` only once it is true (email intake live, ICO registered, insurance held) |
     | (not variables) the marketing content | Fill every double-bracket placeholder (company details in `lib/marketing/site.ts`, the privacy policy's in `components/marketing/PrivacyPolicy.tsx`) and set `PRIVACY_DRAFT` to `false` in `lib/marketing/privacy.ts` after the policy is reviewed. The guard lists any left. |
     | (not a variable) the worker schedule | 🔴 In `vercel.ts` it must be `*/10 * * * *` (needs Vercel Pro). The production project deploys a `production` branch where that one line is changed; the guard refuses production without it. |
   - **Domains:** add your domain and follow Vercel's DNS steps.
   - **Deployment Protection:** Standard.
3. **Xero production app:** see Part 4, step 5.
4. **Anthropic:** create a key in `clearpost-production` (Part 2, step 3).
5. **Migrations:** `npx supabase link --project-ref <production ref>`, then `npm run db:push`. Never run the
   seed. Then check both Advisors.
6. **The release order** for every change: see `docs/runbook.md`, "Releases".

**The deployment guard refuses production unless:**
- `CLEARPOST_PLAN=paid`;
- the worker schedule in `vercel.ts` is `*/10 * * * *`;
- `SENTRY_DSN` and `RETENTION_MODE` are set;
- email intake is set up (`POSTMARK_INBOUND_USER`, `POSTMARK_INBOUND_PASSWORD`, `INBOUND_EMAIL_DOMAIN`, with a
  domain that is not the staging one);
- the Supabase project is the one named in `CLEARPOST_PRODUCTION_SUPABASE_REF`;
- it is the production deployment, never a preview.

---

## Part 7. Email intake (stage C) 🟢

Invoices forwarded to a client's own address (`invoices-<token>@in-staging.getclearpost.co.uk` on staging)
become pending invoices. Design and rules: `docs/inbound-email.md`. Postmark's free plan is enough for staging.
**Nothing here sends email**: no outreach or bulk sending from this domain or Postmark.

### 7.1 Before you start
- Migration **0039** (`20261213000039_inbound_email_intake.sql`) is pushed: `npm run db:push` shows the list,
  then the dry run (check it lists only 0039), then asks before the real push.
- The code with stage C is deployed to staging.

### 7.2 DNS (Cloudflare, your domain `getclearpost.co.uk`)

| Type | Name | Content | Priority | Proxy | When |
| --- | --- | --- | --- | --- | --- |
| MX | `in-staging` | `inbound.postmarkapp.com` | 10 | (MX is never proxied) | now, for staging |
| MX | `in` | `inbound.postmarkapp.com` | 10 | | later, for production |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:<reporting address>` | | DNS only | now |

- **DMARC reporting address:** easiest is Cloudflare's own: **Email > DMARC Management** in your Cloudflare
  dashboard turns it on and gives you an address to use as `rua` (or use Postmark's free DMARC monitoring, which
  also gives you one). `p=none` only collects reports; it changes nothing about delivery. Tighten it later, once
  stage D sends mail and the reports look clean.
- Do **not** add an MX record for the root domain for this; the root stays free for a normal mailbox.
- Postmark's sender records (DKIM and Return-Path) are for stage D (sending), not for intake.
- Check after a few minutes: `nslookup -type=MX in-staging.getclearpost.co.uk` shows `inbound.postmarkapp.com`.

### 7.3 Postmark (you; I never touch your account)
1. Create a server **Clearpost Staging**. (Production gets its own server later, **Clearpost Production**.)
2. Open its **Default Inbound Stream > Settings**:
   - **Inbound domain:** `in-staging.getclearpost.co.uk` (this is what makes every address at that subdomain
     arrive at this server).
   - **Webhook URL:** `https://postmark:<your webhook password>@clearpost-ten.vercel.app/api/intake/postmark`
     (the setup script below prints it with your user name, and the password as a placeholder).
   - **Include raw email content:** leave **off** (it is not used, and it doubles the size).
3. **Retention:** under the server's settings, set how long Postmark keeps message content as low as your plan
   allows, and write the figure into `docs/compliance.md` (Postmark is in the US; it must be named in the privacy
   policy and sub-processor list).
4. Do **not** paste any Postmark token or password into chat.

### 7.4 Vercel
1. Choose a webhook password: 32 or more random letters and digits, used only here. To make one in
   PowerShell: `$b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | % { $_.ToString('x2') })`
   (it prints 48 characters; copy it into Postmark's webhook URL and into the script, and nowhere else).
2. Run `npm run vercel:env:inbound`. It asks for the staging address, the inbound domain
   (`in-staging.getclearpost.co.uk`), the user name (`postmark`) and the password (hidden, twice), checks them
   against the deployment guard, and sets only `INBOUND_EMAIL_DOMAIN`, `POSTMARK_INBOUND_USER` and
   `POSTMARK_INBOUND_PASSWORD`. **Do not** run `vercel:env:staging` again: it makes new encryption keys.
3. **Redeploy**, then check `/api/health` is `{"status":"ok"}`.

### 7.5 The final end-to-end test (fake data only, synthetic PDFs only)
1. In Postmark's inbound stream, use **Check** on the webhook: it should report **200** (Postmark's test
   message is for no client, so nothing is stored). Temporarily change one character of the password in the
   URL and check again: **403**. Put it back.
2. Sign in to staging as the admin. **Settings > Email intake** shows the address with **Copy address**.
   Sign in as the approver: the Email intake page is not available.
3. From your own mailbox, send **one synthetic invoice PDF** from `evals/fixtures/` to the address.
   - Within about a minute it is in the review queue (Processing, then read and checked).
   - **Settings > Email intake > Recent emails** shows it as Accepted (1).
   - Its audit trail starts with Received; Postmark's activity shows the webhook answered 200.
4. **Duplicates:** send the same PDF again in a new email: Recent emails shows "Duplicate: nothing new" and
   the queue does not change.
5. **Not an invoice:** send a synthetic statement or letter PDF: Accepted, then after reading it does not appear
   in the queue (it is dropped as not an invoice; nothing to approve).
6. **Limits:** send an email with 11 small synthetic PDFs: "Dropped: too many files", and an alert on the review
   queue. (Optional: a PDF over about 3.3 MB is refused by Vercel before our code; Postmark shows an Inbound
   Error. Note what Postmark does next.)
7. **Gmail forwarding:** in a Gmail account you control, add the address as a forwarding address. The code
   appears under **Settings > Email intake** within a minute; enter it in Gmail. Create a filter that forwards
   emails with attachments, send that Gmail account a synthetic invoice, and check it arrives in Clearpost.
   This also confirms the envelope recipient works for forwarded mail.
8. **Microsoft 365** (if you have a test tenant): follow the note on the Email intake page to allow forwarding
   for one mailbox, forward a synthetic invoice, check it arrives. Without the policy change it should be blocked
   by Microsoft (expected).
9. **Approve** one emailed invoice as the second user and check the draft bill appears in the Demo Company.
10. Tell me the results, and send me (as text, not a screenshot of the full message) the header names Postmark
    shows for SPF/DKIM results on one message, so the design note can be confirmed.

Only after this passes do you switch `MARKETING_LIVE_INTAKE` to `true` (the marketing claim), and that is
your decision.

---

## Part 8. Notification emails (stage D) 🟢

Clearpost's own emails (approval requests, assigned to you, posting failed, the daily digest, Xero alerts) go
out through Postmark from `notifications@getclearpost.co.uk`. What is sent and why: `docs/notifications.md`.

### 8.1 The sending domain (Postmark and Cloudflare)
1. In Postmark, **Sender Signatures > Add Domain**: `getclearpost.co.uk`.
2. Postmark shows two DNS records. In Cloudflare (getclearpost.co.uk > DNS > Records > Add record), add both
   exactly as shown, with the proxy **off** (grey cloud):
   - **TXT** for DKIM: a name like `20261209xxxxxx._domainkey`, content starting `k=rsa; p=...`;
   - **CNAME** for Return-Path: name `pm-bounces`, target `pm.mtasv.net`.
3. Back in Postmark, press **Verify** next to each. Both must show as verified.
4. The DMARC record from Part 7 already covers this domain.
5. Account approval (requested earlier): until Postmark approves it, emails only reach addresses on your own
   domain. That is fine for a first test to an `@getclearpost.co.uk` address.

### 8.2 Vercel
1. In Postmark, open **Clearpost Staging > API Tokens** and copy the **Server API token**.
2. Run `npm run vercel:env:email`. It asks for the staging address, the sender address
   (`notifications@getclearpost.co.uk`) and the token (hidden), checks them, and sets only
   `EMAIL_TRANSPORT=postmark`, `POSTMARK_FROM_ADDRESS` and `POSTMARK_SERVER_TOKEN`.
3. **Redeploy**.

### 8.3 Sign-in emails through Postmark (Supabase)
In the staging Supabase project, **Authentication > Emails > SMTP Settings**, turn on custom SMTP:
- Sender email `notifications@getclearpost.co.uk`, sender name `Clearpost`;
- Host `smtp.postmarkapp.com`, port `587`;
- Username **and** password: the same Server API token.
Then send yourself a password reset from the staging sign-in page and check it arrives from your domain.

### 8.4 The test (fake data only)
1. As the admin, **Settings > Notifications**: every switch is On.
2. Assign an invoice to the approver account. If that account's address is `@example.com`, the email is
   recorded as suppressed (never sent): use an address on your own domain for a real check, or assign it to
   yourself from the approver account.
3. Wait for the worker (or press **Run** on the cron in Vercel) and check the email arrives, plain text, with a
   link that opens the invoice after sign-in.
4. Turn "Assigned to you" off, assign again: nothing arrives.
5. **Settings > Errors > Emails that could not be sent** lists anything Postmark refused, with the reason.

Production later: a separate Postmark server (**Clearpost Production**) and its own token; the deployment guard
refuses production unless `EMAIL_TRANSPORT=postmark`.
