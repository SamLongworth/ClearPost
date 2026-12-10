# Project brief: Clearpost

Read this whole file before writing any code. It is the source of truth for scope, architecture, design and build order. If something here conflicts with what you think is better, say so and ask. Do not silently change scope.

---

## 1. What we are building

A multi-tenant web platform that automates transactional finance work for UK businesses. A client logs in once and sees the modules they have bought. **The first module is Accounts Payable (AP) automation for Xero.**

**The problem it solves.** Many finance teams have one or two people whose job is to take supplier invoices from an inbox, key them into the accounting system, and move on to the next. That is roughly £40k per head per year in cost. We replace most of that work with a system that reads each invoice, checks it, suggests coding, and queues it for a human to approve before posting a draft bill to Xero.

**Who buys it.**
- SMEs on Xero (and later Sage) with a purchase ledger workload.
- Mid-market firms with an AP team of 1 to 3. They are underserved by cheap capture tools like Dext and Hubdoc, which are built for small Xero users.

**How we win.** Not on capture (Hubdoc is free with Xero and Dext costs about £24 a month). We win on what happens after capture: client-specific coding rules, duplicate and bank-detail controls, approval routing, a full audit trail, and clean posting to the ledger.

**Pricing context (for your understanding, not for the code).** Roughly £6k to £20k setup per client plus £500 to £1,500 a month. The buyer compares us with the cost of a full-time employee, so the product must look and behave like serious finance software. A demo has to impress a finance director.

**The longer plan.** After AP we will add more modules (credit control and cash allocation next, then month-end commentary) on the same shell. So the shell must be clean, but do not over-build it. See section 11.

---

## 2. Principles (these override convenience)

1. **Nothing posts to a client's ledger without a named human approving it.** No exceptions in v1. No "auto-post" mode.
2. **Controls beat confidence scores.** Finance people trust specific checks (duplicate, supplier match, totals reconcile, bank details) more than an AI percentage. The UI leads with checks. Confidence is a small secondary number.
3. **Every action is audited.** Who, what, when, to the second, append-only.
4. **Tenant isolation is non-negotiable.** One client must never see another's data. Enforce it in the database, not only in app code.
5. **Minimum data retained.** Delete invoice PDFs from our storage shortly after they are posted to Xero. Xero holds the document of record.
6. **Boring and reliable over clever.** Prefer simple, well-documented technology. Never invent API endpoints or fields. Read the official docs.
7. **It must look like finance software, not a SaaS template.** See section 8, which is strict.

---

## 3. v1 scope

### In scope
- Login, user accounts, tenants (one per client), roles (admin, approver, viewer).
- Client home page listing their modules, connections and recent activity.
- Xero connection via OAuth 2.0, with encrypted token storage and automatic refresh.
- Sync from Xero: contacts (suppliers), chart of accounts (nominal codes), tax rates, tracking categories.
- Invoice intake by (a) manual upload and (b) a dedicated forwarding address per tenant.
- AI extraction of invoice fields from PDFs and images.
- Document classification: invoice, credit note, statement, other. Non-invoices go to a separate tab.
- Supplier matching to Xero contacts.
- Coding suggestions (nominal code, tax rate, tracking) based on supplier history first, AI second.
- Checks engine (section 6).
- Review queue and invoice detail screens, matching the design in section 8.
- Approval, then posting to Xero as a **draft bill** (ACCPAY invoice with status DRAFT) with the PDF attached.
- Credit notes posted as draft supplier credit notes.
- Append-only audit log, visible per invoice and per tenant.
- Retention job to delete PDFs from our storage after posting (default 7 days, configurable).
- GBP only. Invoices in other currencies are classified and queued as "needs review", never auto-processed.

### Out of scope for v1 (do not build, do not scaffold)
- Sage integration (month 2).
- Microsoft Graph mailbox integration (month 2). Forwarding only for now.
- Purchase order matching, three-way match, payment runs.
- Multi-currency handling.
- Billing and subscriptions (we invoice clients manually).
- A generic plugin or module-registration system.
- A full admin console. Use the database directly for operator tasks.
- Role systems beyond admin, approver and viewer.
- White-labelling, mobile apps, SSO.
- Highlighting extracted fields on the PDF preview (nice to have later).

---

## 4. Architecture

### Stack
- **App:** Next.js (App Router) with TypeScript, deployed on Vercel. Function region London (`lhr1`) where available.
- **Database, auth, storage:** Supabase (Postgres, Auth, Storage, Row Level Security). **London region** (`eu-west-2`) for UK data residency.
- **Background work:** a Postgres-backed `jobs` table processed by a worker route invoked by cron, with retries, backoff and idempotency. Keep it simple. If this becomes painful, we will evaluate Inngest or Trigger.dev later. Do not add one now.
- **Inbound email:** Postmark Inbound (or an equivalent that posts parsed emails and attachments to a webhook). Each tenant gets a unique address such as `inbox+<token>@<our-inbound-domain>`.
- **AI:** Anthropic API. Use `claude-haiku-5-5` first for extraction. Escalate to `claude-sonnet-5-5` when validation fails or confidence is low. Send PDFs as document content blocks. Use tool use or structured output to force a JSON schema. Record model, token counts and cost per invoice.
- **UI:** Tailwind CSS with the tokens in section 8. Radix UI primitives for behaviour (dialogs, selects, tabs). TanStack Table for tables. **Do not use the default shadcn/ui look.** If you use any shadcn components, restyle them fully to section 8.
- **Testing:** Vitest for unit tests, Playwright for key flows, SQL-level tests for Row Level Security.
- **Errors and monitoring:** Sentry. Never send invoice contents or bank details to Sentry or logs.

### Multi-tenancy
- Every business table has a `tenant_id` column and an RLS policy that restricts rows to tenants the signed-in user belongs to.
- The service role key is used only in server code (webhooks, workers). Never ship it to the browser.
- Write automated tests that prove user A cannot read or write tenant B's rows on every table. These tests are a build gate.

### Data model (starting point; refine as needed)
- `tenants` (id, name, slug, inbound_token, created_at)
- `users` via Supabase Auth, plus `memberships` (user_id, tenant_id, role)
- `module_entitlements` (tenant_id, module_key, status). First key: `ap`.
- `connections` (tenant_id, provider, external_org_id, external_org_name, encrypted_tokens, scopes, status, last_synced_at)
- `suppliers` (tenant_id, xero_contact_id, name, default_nominal, default_tax_type, bank_account_encrypted, bank_account_hash, active)
- `nominal_accounts`, `tax_rates`, `tracking_options` (tenant_id, xero ids and display fields)
- `coding_rules` (tenant_id, supplier_id nullable, match conditions, nominal, tax type, tracking, source: learned or manual)
- `invoices` (tenant_id, source, file_path, file_sha256, received_at, doc_type, status, supplier_id, supplier_name_raw, invoice_number, invoice_date, due_date, currency, net, vat, gross, nominal_suggested, tax_type_suggested, tracking_suggested, confidence, checks jsonb, extraction jsonb, model_used, cost_pence, approver_id, approved_at, xero_invoice_id, posted_at, error)
- `invoice_lines` (invoice_id, description, quantity, unit_amount, net, vat, nominal, tax_type)
- `invoice_events` (**append-only** audit log: tenant_id, invoice_id nullable, actor_type: user or system, actor_id, event_type, detail jsonb, created_at with seconds)
- `jobs` (id, tenant_id, type, payload, status, attempts, run_after, last_error)
- `tenant_settings` (retention_days, approval_threshold, auto_ready_confidence, etc.)

Invoice statuses: `received`, `extracting`, `needs_review`, `ready`, `flagged`, `approved`, `posting`, `posted`, `rejected`, `failed`.
Map to UI labels: "Ready to post", "Needs review", "Flagged", "Posted", and so on.

Store money as integer pence or `numeric(14,2)`. Never use floats.

### Design for reuse (lightly)
- Put login, tenancy, connections, intake, audit log and the shell in shared folders.
- Put AP logic in its own module folder (`modules/ap`). A future module should plug into the same shell, but do **not** build a plugin framework. We will extract shared parts when the second module exists.

Suggested structure:
```
/app                 Next.js routes
/modules/ap          AP-specific logic, components, jobs
/lib/xero            Xero client, OAuth, sync
/lib/ai              extraction, prompts, schemas, evals
/lib/checks          checks engine
/lib/audit           audit log helpers
/components          shared UI built to the design spec
/supabase/migrations SQL migrations and RLS policies
/tests               unit, e2e, RLS
/evals               invoice test set and evaluation script
```

---

## 5. Integrations

### Xero (build first)
- OAuth 2.0 authorization code flow. Scopes: use the minimum needed to read contacts, accounts, tax rates and tracking, and to create bills, credit notes and attachments, plus `offline_access`. **Confirm the current scope names in Xero's developer documentation before implementing. Xero changed its platform and pricing in 2026.**
- After consent, call the connections endpoint to get the Xero tenant (organisation) id. Store it per connection.
- Access tokens are short-lived and refresh tokens expire, so refresh proactively and handle revoked or expired refresh tokens gracefully by marking the connection `needs_reauth` and showing it in the UI.
- Bills are created through the invoices endpoint with type ACCPAY and status DRAFT. Attach the PDF through the attachments endpoint.
- Make posting **idempotent**: lock the invoice row, use Xero's idempotency key header if supported, store `xero_invoice_id`, and never double-post on retry.
- Respect rate limits (per-minute and daily, per organisation). Honour `Retry-After`. Do not poll constantly. Prefer webhooks where useful, and sync incrementally.
- Developer tier: the free Starter tier is limited to 5 connections and lower daily call limits. That is fine for pilots. Track the connection count.
- Use a Xero **demo company** for all development. Never develop against a real client's organisation.

### Intake
- **v1:** upload in the UI, plus a per-tenant forwarding address. The client sets an Outlook or Gmail rule to forward invoices to it. This is a copy, not a move, so the original stays in their mailbox.
- Compute SHA-256 of each file for duplicate detection. Ignore tiny images (signatures, logos) and non-invoice attachments by classification.
- **Later:** Microsoft Graph with application permissions, restricted to one mailbox by an application access policy. Read in place. Do not build now.

### Sage
Month 2. Sage Accounting API v3.1 (cloud). Do not build now, but keep the posting code behind an interface (`LedgerProvider`) so Sage can slot in. Do not over-abstract beyond that.

---

## 6. Extraction and checks

### Extraction pipeline
1. Receive file. Store it in a private bucket under `tenant_id/invoice_id`.
2. Classify document type: invoice, credit note, statement, other.
3. Extract with the AI model into a strict JSON schema: supplier name and address, invoice number, invoice date, due date, currency, net, VAT, gross, PO number if present, bank details (sort code, account number, IBAN), payment terms, line items (description, quantity, unit amount, net, VAT rate).
4. Validate with code, not the model: dates parse, amounts are numeric, net plus VAT equals gross within 1p, currency is GBP.
5. If validation fails or confidence is low, retry once with `claude-sonnet-5-5`. If it still fails, set status `needs_review` with the reason.
6. Match supplier to a Xero contact (exact, normalised, then fuzzy). If none matches, show "new supplier" and require a human to confirm or create.
7. Suggest coding in this order: (a) the supplier's most frequent previous coding from our history and Xero history, (b) a `coding_rules` match, (c) the AI's suggestion constrained to the tenant's real chart of accounts. **The model must only choose codes that exist in the tenant's chart.** Never let it invent one.
8. Run the checks engine and set the final status.

Store the model name, token counts and estimated cost per invoice. Target cost is well under 5p per invoice.

### Checks engine (each check returns pass, warn or fail, with a plain-English reason)
1. **Duplicate:** same file hash, or same supplier + invoice number, or same supplier + gross + date within a window.
2. **Supplier match:** matched to an active Xero contact.
3. **Totals reconcile:** net plus VAT equals gross, and line totals match the header.
4. **Bank details match:** extracted bank details match the stored details for that supplier. A mismatch is a **fail**. A new supplier with bank details is a **warn**. This is a major fraud control.
5. **Sanity:** invoice date not in the future or older than 12 months, VAT rate plausible, currency GBP.

Status logic: any fail means `flagged`. Any warn or unmatched coding means `needs_review`. All pass and coding confidence above the tenant's threshold means `ready`. Even `ready` invoices require human approval.

The UI shows four small indicators and a short label per invoice (for example "4 of 4 passed" or "Bank details differ"). See section 8.

### Evaluation harness (build early)
- `/evals` holds a set of 50 to 100 **anonymised or synthetic** invoices, including awkward cases: credit notes, multi-page PDFs, scans, foreign currency, statements, invoices with several VAT rates, and near-duplicates. **Never use real invoices from any current or former employer.**
- An eval script reports field-level accuracy, status accuracy, cost per invoice and latency. Run it on every change to prompts or models.
- **Target:** at least 95% of fields correct on the test set, and zero invoices wrongly marked `ready` when a check should have failed.

---

## 7. Security and compliance requirements

- Encrypt Xero tokens and stored bank details at rest (application-level encryption with a key from environment secrets, or Supabase Vault). Never store them in plain text.
- Least-privilege Xero scopes.
- Row Level Security on every table, with automated tests.
- MFA available for all users. Enforce it for admins.
- Append-only audit log. Revoke UPDATE and DELETE on it from application roles.
- Never log invoice contents, bank details or tokens. Never send them to third-party monitoring.
- Private storage buckets, signed URLs with short expiry for previews.
- Retention: delete PDFs from storage after the configured period once the invoice is `posted` or `rejected`. Keep extracted metadata and the audit log.
- Rate-limit public endpoints and verify webhook signatures (Postmark and Xero).
- Secrets only in environment variables. Provide `.env.example`. Never commit secrets.
- UK GDPR: we act as a processor. Keep a record of what data we store and where. Region: London.

---

## 8. Design specification (strict)

**Source of truth:** a design canvas exists with three screens: *Review queue*, *Invoice detail (flagged)* and *Client home: modules*. The review queue layout is approved and must be mimicked closely. The other two use the same system but have not had the latest refinements applied (the top navigation and the checks/audit treatment). Apply the review-queue patterns across all screens.
Canvas link (for the human): https://claude.ai/artifact/SUL7Hsqxmb9JZEMUbiov52

**Redesign, 6 Dec 2026 (the founder's direction; it overrides the older text below where they differ):** more contrast and structure, mostly black and white, with status colours kept for meaning only and ink blue `#23407A` as the single accent. There is a black (`#14181F`) top bar with a white logo and navigation; the active link has a 2px `#C9D3E8` underline, because ink blue fails contrast on black. The context bar stays white beneath it. The page background is `#FAFBFC`. The review queue leads with a strip of four large counts (waiting for approval, flagged, on hold, posted this week), and its table has a black header row and 52px rows; "Due in the next 7 days" and "Posted without edits" moved to the Metrics page. The invoice detail has a black header band (supplier, amount, due date, status), then the extracted fields and checks on the left and the document on the right, with a sticky action bar. The approver portal uses the same frame and band. Every token is listed in `docs/design-tokens.md`.

**Direction:** dense and precise, light theme, finance-grade. It should feel like serious accounting software. It must not look like a generic SaaS template.

### Hard rules
- No box shadows. No gradients. No glow. No blur or glass effects.
- No pill-shaped buttons or heavily rounded corners. Use the radii below only.
- No emoji. No sparkle or "AI" icons. Do not label things "AI-powered".
- No left-border accent cards.
- No sidebar. Navigation is a **top bar**.
- Do not use the default shadcn/ui look.
- Hairline borders define structure. White surfaces on a light grey page.

### Tokens
```
Colours
  page background      #F6F7F8
  surface              #FFFFFF
  surface subtle       #FAFBFC   (table header, footers)
  border               #E2E5E9
  border strong        #CBD1D8   (inputs, secondary buttons, totals rule)
  row divider          #EEF0F3
  text                 #14181F
  text secondary       #3A4350
  text muted           #5B6572
  accent               #23407A   (primary buttons, active nav, links)
  accent hover         #16294F
  accent tint          #EEF1F7

Status chips (text must always be present, never colour alone)
  Ready to post        bg #E6F2EC   text #17603B
  Needs review         bg #FBF0DC   text #7A4A00
  Flagged              bg #FBE6E4   text #9B1C13

Check indicators (8px squares)
  pass #1E7A4C    warn #C9831A    fail #B3261E

Radii       chips 2px, buttons and inputs 3px, panels 4px
Type        Inter 400/500/600 for UI
            JetBrains Mono 400/500 for invoice refs, nominal codes, timestamps
Sizes       base 13px, table 13px, small/labels 12px,
            page title 22px/600/-0.015em, KPI value 20px/600
Numerals    always tabular (font-variant-numeric: tabular-nums)
Heights     top bar 56px, context bar 44px, table row 44px,
            primary/secondary buttons 36px, small buttons 32px, context selects 28px
Page        padding 24px 32px, gaps 16 to 20px
```

### Review queue layout (build exactly in this order, top to bottom)
1. **Top bar (56px, white, bottom border).** Left: brand mark (20px square, accent, simple glyph) and wordmark. Then the primary nav as text links: Overview, Review queue, Suppliers, Activity log, Settings. The active link is accent-coloured with a 2px accent underline. Right: avatar as a 28px square with initials (radius 3px, dark fill).
2. **Context bar (44px, white, bottom border).** Entity selector, Period selector, currency (GBP) and the last Xero sync time to the second at the right with a small green square. Small labels, native-style selects at 28px height.
3. **Page header.** H1 "Review queue", one line of muted subtext. Right: a secondary "Upload invoice" button and a primary "Post N to Xero" button.
4. **KPI strip.** One bordered container with four equal cells separated by 1px dividers: *Awaiting approval* (£ value, invoice count and flagged count), *Due in the next 7 days* (£ value, count), *Posted to Xero in [month]* (£ value, count), *Posted without edits* (%, target). Lead with money, not counts.
5. **Table panel** (white, 1px border, 4px radius), containing tabs (All, Needs review, Ready to post, Flagged, Posted, each with a count; active tab accent with a 2px underline) and the table.
6. **Table columns:** checkbox, Supplier, Invoice (mono), Received (mono, date and time to the second), Due, Net, VAT, Gross (bold), Nominal (mono, code only), Checks (four squares plus a short plain-English label), Conf. (small muted %), Approver, Status (chip). Numeric columns right-aligned with tabular figures. Wide tables scroll horizontally inside the panel.
7. **Totals row** under the table: "Total, N invoices shown" with net, VAT and gross sums, on the subtle surface colour with a stronger top rule.
8. **Table footer:** left, a summary of selected invoices and total gross with a note that preparer and approver are logged to the second. Right, "Showing N of M".

### Formatting rules
- Dates: `28 Nov 2026`. Timestamps: `28 Nov 2026 16:02:31`, Europe/London.
- Amounts: thousands separators, two decimals, no currency symbol inside table cells. Currency symbol appears in KPIs and headings.
- **Negative amounts and credit notes in brackets:** `(82.50)`.
- Never rely on colour alone. Status is a text chip. Checks have a text label.
- Reasons use plain English: "Bank details differ", "Matches BP-20481", "Coding unclear", "Confirm VAT exempt". Not jargon, not marketing.

### Invoice detail screen
Top bar, then a breadcrumb row with invoice reference, supplier, status chip and previous/next controls. Two columns:
- **Left:** document preview on a grey surround (white page, hairline border, no shadow), then an **Audit trail** panel (timestamped list).
- **Right (about 440px):** an alert panel when flagged (red tint, clear reason); *Extracted fields* list with a small per-field confidence figure; *Coding* panel (nominal code select with the reason for the suggestion, tax rate, cost centre); *Checks* list with a Passed/Failed label per check; then actions. The primary action ("Approve and post draft bill to Xero") is **disabled** while any check has failed, with a one-line explanation, and secondary actions "Hold and contact supplier", "Mark bank details verified", "Reject". Marking bank details verified must require a note and be written to the audit log.

### Client home screen
Top bar, then the client name as H1; a grid of **module cards** (name, state label Active or Available, one-sentence description, a small meta line, one button); below, two panels side by side: **Connections** (Xero, invoice mailbox, Sage, each with a state label and a Manage or Connect button) and **Recent activity** (timestamped list).

### Accessibility
- Real `<table>`, `<th scope>`, `<label>`, `<button>`, `<a>` elements. No clickable divs.
- Text contrast at least 4.5:1. Visible focus rings (2px accent outline).
- Keyboard: full tab order, and in the review queue `J`/`K` to move rows and `Enter` to open (nice to have, after the core works).

### Copy rules
Plain, precise finance vocabulary: *draft bill, nominal code, approver, preparer, supplier, credit note, audit trail*. No hype words, no exclamation marks, no emoji.

### Implementation
- Define the tokens once as CSS variables and a Tailwind theme. Components must read from tokens, never hard-coded hex values.
- Build a small set of components first (Button, Input, Select, Chip, CheckIndicator, DataTable, Panel, TopBar, ContextBar, KpiStrip, Tabs). Then compose screens.
- Use realistic seeded sample data in a demo tenant so every screen looks real. Mark it clearly as sample data in the UI header.

---

## 9. Roadmap (four weeks)

Build in this order. Do not start a later item before the earlier gate is met.

### Week 1: Shell and Xero connection
- Days 1 to 2: repo, Supabase project (London), migrations, RLS policies and **RLS tests**, auth with MFA, tenants and memberships, module entitlements, top bar and context bar, client home screen with real data, design tokens and base components.
- Days 3 to 4: Xero OAuth, encrypted token storage, refresh, `needs_reauth` handling, sync of contacts, nominal accounts, tax rates and tracking categories. Use a Xero demo company.
- Day 5: the Review queue screen built to the design with seeded data and the totals row. Audit log table and helper.
- **Gate:** a user can sign in, see their modules, connect a Xero demo company, and see synced suppliers and accounts. RLS tests pass. The review queue matches the design.

### Week 2: Intake, extraction and checks
- Upload and forwarding address intake, file storage, file hashing.
- Classification and extraction pipeline with the strict schema, validation and Haiku-to-Sonnet escalation.
- Supplier matching and coding suggestions from history, constrained to the tenant's chart.
- Checks engine with all five checks.
- `/evals` set and the evaluation script.
- Invoice detail screen wired to real data.
- **Gate:** on the eval set, field accuracy is at least 90% (aim for 95%) and no invoice is wrongly marked `ready`. Real uploads flow into the queue.

### Week 3: Approve, post and harden
- Approval flow (approver recorded with timestamp), "mark bank details verified" with required note.
- Posting draft bills and credit notes to Xero with PDF attachment, idempotency, retries and clear failure states.
- Rate-limit handling, job retries, dead-letter handling and an error view.
- Retention job that deletes PDFs after posting.
- Sentry (with no sensitive data), basic metrics (processed, auto-ready rate, failures, cost).
- **Gate:** end to end from forwarded email to a draft bill in the Xero demo company with the PDF attached and a full audit trail. Re-running a job never creates a duplicate bill.

### Week 4: Pilot-ready
- Polish every screen to the design. Check loading, empty and error states.
- Demo tenant with seeded data for sales demos.
- Onboarding checklist in the UI (connect Xero, set forwarding rule, set approver).
- Per-tenant settings page (retention days, approval threshold, ready confidence threshold).
- Test with at least 500 synthetic invoices for performance and cost.
- Security review against section 7. Write a short operator runbook (how to onboard a client, how to investigate a failed invoice, how to revoke a connection).
- **Gate:** ready to run a 30-day pilot on a real client's Xero.

### After week 4
Month 2: Microsoft Graph mailbox integration, Sage Accounting connector, accuracy tuning from pilot data. Then extract the shared core and build the credit control and cash allocation module.

### Parallel track (owner is the founder, not for this repo)
Week 1: record a demo video. Weeks 1 to 2: start LinkedIn outreach to finance leads at companies advertising purchase ledger or AP roles. Weeks 2 to 3: book discovery calls and offer paid audits. Week 4 onward: pilots at a fixed price.

---

## 10. Definition of done (every task)

- Typecheck, lint and tests pass.
- New tables have RLS policies and RLS tests.
- No secrets, tokens or invoice content in code, logs or commits.
- UI uses the design tokens and matches section 8.
- Any new external call handles errors, timeouts and rate limits.
- Actions that change data write an audit event.
- A short note in `/docs` for anything an operator needs to know.

---

## 11. How to work

1. Build in the order of section 9. After each gate, summarise what works, what does not, and what you assumed.
2. Commit in small, logical steps with clear messages.
3. Do not add features, abstractions or dependencies not listed here without asking.
4. Read official docs (Xero, Anthropic, Supabase, Postmark) before using an API. Do not guess endpoints, scopes or field names. If the docs conflict with this brief, tell me.
5. Write the RLS tests and the eval harness early. They protect the product and the reputation of the business.
6. Keep AP logic under `modules/ap` and shared infrastructure in shared folders, but do not build a plugin system.
7. When unsure about scope, security or the design, ask before building.

---

## 12. Assumptions and open questions

- Product name is **Clearpost**, with the domain clearpostfinancial.co.uk. Trademark (UK IPO), Companies House and social handle checks are still the founder's to complete. Keep the name in one config constant so it is easy to change. The site and emails must not imply FCA-regulated activity: Clearpost is software and automation, not financial advice.
- Inbound email domain and provider account to be decided. Use Postmark's sandbox for development.
- Approval thresholds and second-approver rules: v1 supports a single approver, but the schema should allow a second approver later.
- Whether clients on Xero's lowest tiers have all the features we use (for example attachments and tracking categories) must be verified on the demo company.
- Mid-market clients on Sage 200, Sage 300 or X3 are a later opportunity and need separate integration research. Do not assume their APIs.

---

## 13. First prompt

> Read PROJECT_BRIEF.md in full. Then start Week 1, Days 1 to 2 only. Set up the Next.js and Supabase project, the migrations for tenants, memberships, module_entitlements, connections, invoices and invoice_events, the RLS policies and RLS tests, authentication, and the design tokens and base components from section 8. Build the top bar, context bar and client home screen with seeded sample data. Do not start Xero or AI work yet. Before writing code, give me a short plan with the folder structure, the migration list and the questions you have. Wait for my answer.
