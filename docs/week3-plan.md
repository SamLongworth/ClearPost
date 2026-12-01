# Week 3 plan: approve, post and harden

Working notes for Week 3. The brief (`PROJECT_BRIEF.md`, section 9) is the source of truth for scope; this
file collects what earlier days left for Week 3, so nothing is lost. Nothing here is built yet.

## From the brief

- Approval flow, with the approver and timestamp recorded. "Mark bank details verified" with a required
  note, written to the audit log.
- Posting draft bills and credit notes to Xero with the PDF attached, idempotency, retries and clear
  failure states.
- Rate-limit handling, job retries, dead-letter handling and an error view.
- A retention job that deletes PDFs after posting.
- Sentry (no sensitive data) and basic metrics: processed, auto-ready rate, failures, cost.
- **Gate:** end to end from a forwarded email to a draft bill in the Xero demo company, with the PDF attached
  and a full audit trail. Re-running a job never creates a duplicate bill.

## Carried over from Weeks 1 and 2

- **Approval rules already enforced by the database (migration 0023).** A person may approve only a
  `ready` or `needs_review` invoice, never a `flagged` one. Users can never set `ready` or `flagged`, or
  write checks. The approval UI must follow these rules.
- **Re-checking.** After a person resolves a check (for example marks bank details verified), the server
  must run the checks again. A user cannot clear `checked_at` to do it.
- **Retention.** The retention job must also sweep orphaned uploads: files whose browser never completed
  the upload (`docs/invoice-intake.md`).
- **Xero scopes.** `accounting.invoices` and `accounting.attachments` were requested in Week 1 so clients
  consent once (`docs/xero.md`).
- **Monitoring.** Per `docs/compliance.md`.

## Note: department approver (not built; for Week 3 planning)

Requested by the founder on 2026-12-01 as a Week 3 item: route each invoice to an approver for its
department, instead of one approver for the whole tenant. Only a note for now; no schema, UI or code yet.

Questions to settle before building:

- How an invoice's department is determined. Options include a tracking category (cost centre) from Xero,
  the supplier, the nominal code, or a manual choice.
- Who approves when no department applies, or that department's approver is away: the tenant's default
  approver, or an admin.
- Whether the approval threshold (`tenant_settings.approval_threshold`) adds a second approver above an
  amount.
- Visibility: whether department approvers see only their own invoices or the whole queue. RLS must
  enforce the answer, not the UI.

How it fits what exists:

- It builds on the `approver_id` and `second_approver_id` columns, the "set approver" step in the Week 4
  onboarding checklist, and the approval rules above.
- The assignment must be recorded in the audit log.
