# Compliance notes: data handling for invoice processing

Status: working draft for the founder. Statements marked **Verify** have not been confirmed against the provider's current terms and must be checked before a client pilot. This is a description of what the software does, not legal advice.

Clearpost acts as a **processor** for its clients (the controllers) under UK GDPR. Invoices contain business contact details, and sometimes sole-trader names, addresses and bank details, which are personal data.

## 1. What is sent to Anthropic

Each invoice is processed by the Anthropic API (models `claude-haiku-5-5`, escalating to `claude-sonnet-5-5`). Per call:

| Sent | Purpose |
| --- | --- |
| The invoice file itself (PDF or image), as uploaded or forwarded | Reading the document |
| A fixed instruction and a JSON schema | Extraction |
| For the coding call only: that tenant's active expense nominal codes and names, tax rate names, the supplier name and line descriptions | Choosing a nominal code from the tenant's real chart |

Not sent: other tenants' data, user names or email addresses, Xero tokens, encryption keys, the sender's email address or subject line, stored bank details of any supplier, or any other invoice. One tenant's data per call, one invoice per call. Prompts are not logged by Clearpost; model output is stored only as the structured fields described below.

Bank details printed on an invoice are inside the file, so they are sent to Anthropic when the invoice is read. There is no way to read the document without that.

Cost and usage are recorded per call in `ai_calls` (model, token counts, latency, cost). No prompt or output text is stored there.

## 2. What Clearpost stores, and where

All in Supabase (London, `eu-west-2`), tenant-isolated by row level security.

| Data | Where | Notes |
| --- | --- | --- |
| Invoice file (PDF/image) | Private storage bucket `invoices`, path `tenant_id/invoice_id` | Deleted after posting or rejection (below). Never publicly readable; previews use short-lived signed URLs. |
| Extracted fields (supplier, number, dates, amounts, lines, PO, VAT/company number, payment terms) | `invoices`, `invoice_lines`, `invoices.extraction` | Bank details are removed from `extraction` before it is stored. |
| Bank details from invoices and suppliers | `invoice_bank_details`, `supplier_bank_accounts` | AES-256-GCM ciphertext (versioned keys) plus a keyed HMAC for comparison. Clients can read only a masked display string (sort code and last four digits). |
| Suppliers' bank details from Xero (stage 3b) | `supplier_bank_accounts` (source `xero`), `suppliers.xero_bank_seen_at`, `suppliers.xero_bank_unreadable` | See "Bank details from Xero" below. |
| Bank verifications | `bank_verifications` | Who verified, when, how (method), their note, and the masked display. Plus the keyed hash, which clients cannot read. Append-only. |
| Xero tokens | `connection_secrets` | AES-256-GCM ciphertext, service role only. |
| Synced Xero reference data (contacts, nominal codes, tax rates, tracking, coding history counts) | `suppliers`, `nominal_accounts`, `tax_rates`, `tracking_options`, `supplier_coding_history` | History holds counts per supplier, nominal and tax type, no amounts. |
| Inbound email metadata | `inbound_messages` | Provider message id, sender address, attachment counts, outcome. No subject, no body. |
| Audit trail | `invoice_events` | Append-only: who, what, when to the second. Contains no invoice contents or bank details. |
| Model usage | `ai_calls` | See section 1. |
| User accounts | Supabase Auth (email, password hash, MFA factors) | |

### Bank details from Xero

What is read: the contact's `BankAccountDetails` field, during the normal contact sync (scope
`accounting.contacts.read`, already granted). It is a free-text field.

What is stored, per supplier, only when the field holds exactly a UK sort code and 6–8 digit account number,
or an IBAN with a valid checksum:
- the details, encrypted with AES-256-GCM (the same versioned keys as tokens), bound to that supplier's
  record;
- a keyed HMAC-SHA256 of the normalised details (`BANK_HASH_KEY`), used only to compare with invoices;
- a masked display string: sort code and the last four digits of the account, or the last four of the
  IBAN;
- `source = xero`, and when the details replaced different ones in a later sync, the date of the change and
  who acknowledged it.

A field that is empty, or missing from Xero's response, counts as no details.

What is not stored: Xero's raw text, ever. When the field cannot be read strictly, only the fact that Xero
holds unreadable details is kept (`suppliers.xero_bank_unreadable`). The bank account name and payment
reference that Xero also returns (`BatchPayments`) are not read.

Who can see it: no user can read the ciphertext or the hash. Members of the tenant with two-step
verification see the masked display. The audit event `xero.bank_details_changed` holds the supplier's name,
the kind of change and the masked display, never the details.

Ranking: an account an admin verified is never changed by a sync, and while a supplier has one, details from
Xero cannot make an invoice pass.

## 3. Retention

| Data | Retention | Status |
| --- | --- | --- |
| Invoice files | Deleted `retention_days` after the invoice is posted or rejected (default 7, per-tenant setting) | Built (Week 4 stage A, migration 0034, `modules/ap/pipeline/retention.ts`). Daily job per tenant; **dry run unless `RETENTION_MODE=delete`**. Never deletes a file for an invoice awaiting approval or posting, with a pending department request, or without a posting/rejection time; each deletion recorded (`file_deleted_at`) and audited (`invoice.file_deleted`) |
| Extracted fields and audit trail | Kept while the client is a customer | Decide the end-of-contract period (see section 5) |
| Encrypted bank details | Kept while the supplier relationship exists, because change detection needs them | Decide deletion rules |
| Xero tokens | Deleted on disconnect | Built |
| `inbound_messages`, `ai_calls` | Kept with the audit trail | |
| Walkthrough requests (`marketing.leads`: email, accounting system, optional comment, IP hash) | Deleted after 24 months | **Not built.** No deletion job yet; until then delete by hand (see `docs/leads.md`). The IP is stored only as a keyed hash |
| Anthropic, Postmark, Vercel, Supabase copies | Set by each provider | **Verify** each (section 4) |

## 4. What you need to verify before a pilot

For each provider, confirm the current terms and record the answer.

**Anthropic (AI processing)**
- Which agreement applies to API use (commercial terms), and that it includes a **data processing agreement** covering UK GDPR.
- Whether API inputs and outputs are used for model training (check the current commercial terms, not assumed).
- How long inputs and outputs are retained by default, whether the shorter or zero-retention options are available to your account, and whether you want them. The newest models may carry retention conditions. **Verify** per model.
- Where processing happens. Invoices are **not** processed in London. Confirm available regions, any option to restrict processing to the UK or EU, and the international-transfer mechanism (UK addendum or IDTA).
- Anthropic's published **sub-processor list** and how you are notified of changes.
- Whether prompts are reviewed for abuse or safety and under what conditions.

**Postmark (inbound email)**
- DPA and sub-processor details; Postmark is a US company. Inbound messages, attachments included, pass through and are stored by Postmark for a period. **Verify** that retention period and whether it can be shortened.
- Stage C (2026-12-08): Postmark **processes every inbound email in the US**. The privacy policy, the client data
  processing agreement and the sub-processor list must name it, with the transfer mechanism from Postmark's DPA.
  What Clearpost itself keeps from each email, and for how long: `docs/inbound-email.md`, "What is kept and for
  how long" (no subject or body; sender addresses 30 days; Gmail confirmation codes 7 days; non-invoices kept 30
  days after they are dropped, so an admin can restore one, then deleted).
- The server's inbound retention setting.

**Supabase (database, auth, storage)**
- DPA, confirmation that the project is in London, backup retention (backups contain encrypted files and rows), and sub-processors.

**Vercel (hosting)**
- DPA; function region is London (`lhr1`) but confirm where request logs, build artefacts and edge routing are processed. Confirm that no request or response bodies are logged.

**Xero**
- Xero API terms for stored data; the client is the controller of its Xero data. Confirm what you may retain after disconnect.

**Monitoring (from Week 3)**
- Sentry or equivalent: confirm data region and DPA, and that scrubbing prevents invoice contents, bank details and tokens from being sent.

## 5. Records and documents to create

- **Record of processing activities** (ROPA) entry for this service, using sections 1 to 3.
- **Sub-processor list** for clients: Anthropic, Supabase, Vercel, Postmark, and later Sentry. Include purpose, location and transfer mechanism. Decide how clients are notified of changes.
- **Client data processing agreement** that matches what the software actually does. Cover: instructions, confidentiality, security measures (below), sub-processors, assistance with data subject requests, breach notification, deletion or return on termination.
- **DPIA screening.** Automated reading of documents that include bank details is likely to need at least a documented screening.
- **Privacy information for clients' suppliers** (individuals named on invoices) is the client's duty as controller. Offer wording they can reuse.
- Decide the **end-of-contract deletion period** for extracted data and the audit trail.
- A short **security measures** statement for the DPA. What the software does today: row level security tested in CI; MFA enforced in the database for writes and settings; encrypted tokens and bank details with key rotation; append-only audit log; private storage with short-lived URLs; secrets only in environment variables; no invoice contents, bank details or tokens in logs.

## 6. Regulatory positioning

Clearpost is software and automation, not financial advice, and is not described as FCA-regulated activity anywhere in the product or its emails. Nothing posts to a client's ledger without a named human approving it.
