# Department approver portal (phase 2): plan

**Status: draft for the founder's approval (2026-12-02). Nothing here is built until it is approved.**
Built first in Week 4, before stages A to J (docs/week4-plan.md, "Order"). It builds on the phase 1 design in
docs/week3-plan.md, sections 7 and 8.

## What it does

1. An AP user (admin or approver) sends an invoice awaiting approval to a named **budget holder**, for
   example the Head of Marketing, with an optional note.
2. The budget holder gets an email holding **only a link, the invoice number and the supplier name**. Never
   amounts, bank details or document content.
3. They sign in with **two-step verification**, every session, and land in a separate **portal**. It shows
   only invoices sent to them, and nothing else in the organisation.
4. In the portal they **approve** (comment optional) or **reject** (comment required). Decisions happen
   only there. The email link opens a page and never decides anything, and replying to the email does
   nothing.
5. The invoice returns to AP as "Approved by Marketing" (or rejected, with the reason). AP posts it to Xero
   as now. The approval is recorded with its type (`department`) and the request it answers.

Every step is audited. Segregation of duties applies. Not in this phase: routing rules by supplier or
amount, reminders, delegation, thresholds.

## Data (migrations 0029 and 0030)

0029 only adds the enum value, because Postgres cannot use a new enum value in the transaction that adds it.

- **`membership_role` gains `budget_holder`.** One membership per user per tenant, as now, so a budget
  holder can't also be an AP user in the same organisation.
- **`departments`** (tenant, name) and **`department_members`** (department, user): labels for display
  ("Approved by Marketing") and for choosing a budget holder.
- **`approval_requests`:**

  | Group | Fields |
  | --- | --- |
  | Identity | id, tenant, invoice |
  | Who | `requested_by`, `assignee` (a budget holder), `department_id` |
  | Content | `note` (optional), `decision_comment` |
  | State | `pending`, `approved`, `rejected` or `cancelled` |
  | Times | `created_at`, `decided_at` |

  - At most one pending request per invoice.
  - Recorded fields are immutable. Only the decision functions move the state on, and nothing is ever
    deleted.
- **`email_outbox`** (service role only): every email the app sends.

  | Group | Fields |
  | --- | --- |
  | What | template, recipient user and address, subject, text, link |
  | Links | invoice and request ids |
  | State | `outbox` (development), `queued`, `sent` or `failed`, with times |

  It is the send queue in production too. Bodies are short, fixed templates.

## Who sees what

One rule: **`can_view_invoice(tenant, invoice)`** becomes:
- AP staff (`admin`, `approver`, `viewer`) with two-step verification: every invoice in their tenant, as
  now;
- a budget holder with two-step verification: only invoices with a request **assigned to them** (pending
  or decided).

A new **`is_staff(tenant)`** (a member with an AP role) replaces `is_member` wherever a budget holder must
see nothing. Budget holders then see only:
- their invoices and their lines;
- the document (through the existing access-checked file route);
- their own requests and decisions;
- the request-related audit events on their invoices;
- their own membership and their tenant's name.

Everything else is staff-only: suppliers, bank details of any kind, bank verifications, postings, Xero
data, checks history events, AI calls, settings and connections.

**Exposure to agree (question 4).** Postgres column grants apply to all signed-in users alike. So a budget
holder who calls the API directly could read every column of *their own* invoices, including the check
results text and coding, not only what the portal shows. None of those columns holds bank details or
document text. The alternative is a portal-only read function returning just the fields shown, with invoices
otherwise staff-only.

## Database functions (all two-step verified, audited, in one transaction each)

| Function | Who | What |
| --- | --- | --- |
| `request_department_approval(invoice, assignee, department, note)` | admin, approver | Invoice awaiting approval and checked, no pending request; the assignee is a budget holder of the tenant and did not upload, code or verify the bank details. Queues the email. |
| `cancel_department_request(request, comment)` | the requester or an admin | Pending only; comment required. |
| `department_approve(request, comment)` | the assignee only (budget holder) | Pending, invoice still awaiting approval and not on hold, segregation rules hold. Approves the invoice (approver recorded, `invoice_approvals.kind = 'department'`, `request_id`), **without posting**. |
| `department_reject(request, comment)` | the assignee only | Comment required. The invoice goes back to AP (question 2). |
| `request_posting(invoice)` | admin, approver | Posts an approved invoice that was not posted at approval (needed for department approvals; today only "approve and post" exists). |

While a request is pending:
- AP approval is refused ("Waiting for approval from Marketing");
- editing the invoice's figures, supplier or coding is refused (question 5);
- AP rejecting it or sending it back cancels the request, audited.

**Audit events** (users cannot forge them; `log_event`'s deny list is extended):
- `invoice.approval_requested`, `invoice.approval_request_cancelled`;
- `invoice.department_approved`, `invoice.department_rejected`;
- `invoice.posting_requested`;
- `invoice.approval_request_email_queued` (system; records that an email was queued, never its content).

## Emails: a sending interface with a local outbox

`lib/email` has one interface, `sendEmail({ template, to, data })`, with fixed templates whose only data is
the link, the invoice number and the supplier name. Unit tests assert that nothing else can appear.

- **Transport `outbox`** (default, and the only one until stage D): writes to `email_outbox` and sends
  nothing. In development, **/dev/outbox** shows every message as the recipient would see it. The page
  exists only when `NODE_ENV` is not `production`.
- **Transport `postmark`**: added in stage D. It sends queued rows, and failures are retried and shown on
  the Errors page.
- **Sent by a job** (`email.send`) after the request is committed, so a failed send never undoes a decision.
- **Links** are `<APP_BASE_URL>/portal/<request id>`. A link carries no token and opens nothing without
  signing in.
- **Templates:**
  - to the budget holder: "An invoice needs your approval";
  - to the requester: "Marketing approved / rejected an invoice" (question 8).

## Screens

- **Portal** (`/portal`): a separate layout with no AP navigation, using the same design tokens.
  - A list: waiting for you, then decided.
  - A detail page: the document, supplier, number, dates, amounts and lines, the requester and their note,
    and Approve (optional comment) or Reject (required comment). Read-only once decided.
- **AP detail screen:**
  - "Send for approval": choose the budget holder (and department), with an optional note.
  - The Approval section shows the request and its outcome.
  - "Post to Xero" for an approved invoice that hasn't been posted.
- **Queue:** labels "Awaiting Marketing" and "Approved by Marketing".
- **Admin page "Budget holders":**
  - invite by name, email and department (Supabase's invitation; locally it arrives in Mailpit);
  - remove a budget holder;
  - manage departments.
- **Routing:** a budget holder is always sent to `/portal`. Every AP page and API route refuses them.

## What existing code and tests change

**Database**
1. `can_view_invoice`: the budget-holder branch above.
2. Read policies on `is_member` move to `is_staff`:
   - `suppliers`, `supplier_bank_accounts`, `nominal_accounts`, `tax_rates`, `tracking_options`;
   - `coding_rules`, `supplier_coding_history`;
   - `connections`, `tenant_settings`, `module_entitlements`;
   - `inbound_messages`, `ai_calls`.

   `tenants` and `memberships` (own row) stay as they are.
3. Policies on `can_view_invoice` that budget holders must not use move to staff-only:
   - `invoice_bank_details`, `bank_verifications`, `xero_postings`.

   Split rules for two tables: `invoice_events` (staff see all; budget holders see only request events) and
   `invoice_approvals` (staff see all; budget holders see only their own).
4. **`tenant_member_names`** returns every member to any member today. For a budget holder, it returns only
   themselves and the people who sent them requests. **`tenant_approvers`** returns nothing to a budget
   holder. A new `tenant_budget_holders` serves AP's picker (staff only).
5. Decision rules:
   - `approval_blocker`: the pending-request message;
   - `invoices_protect_decided` and `invoice_lines_record_coder`: frozen while a request is pending;
   - `reject_invoice` and `send_back_to_review`: cancel a pending request;
   - `log_event`: the deny list.
6. Unchanged, but pinned by tests: every `has_role(...)` list omits `budget_holder`, so the AP decision
   functions, `log_event` and `posting_xero_message` refuse budget holders.

**App: role checks that would let a new role through**
Several routes check roles with a deny-list (`role === "viewer"`). A budget holder would pass:
- `app/api/invoices/upload/start` (it issues a signed upload URL with the service role) and `.../complete`;
- `app/api/xero/sync` (it queues a sync with the service role);
- `modules/ap/actions.ts` (coding) and `modules/ap/inboundActions.ts`;
- the UI checks `canUpload`, `CodingForm` `editable` and `InboundAlerts` `canAcknowledge`.

These all become allow-lists, through one helper (`isStaff(role)`, `canWrite(role)`). The database refuses
most of these anyway, but the upload start and sync routes act with the service role, so the app check is
the only guard there.

**App: other changes**
- The `Role` type.
- `MFA_REQUIRED_ROLES` gains `budget_holder`.
- `getShellContext` and the proxy send budget holders to `/portal`. The shell layout and every AP page
  refuse them.

**Tests**

| Test | Change |
| --- | --- |
| `010_rls_enabled`, `020_tenant_isolation` | The new tables |
| `030_roles` | The new role can't write anything AP can |
| `070_mfa` | Budget holders need two-step verification |
| `100`, `110`, `120` | Budget-holder negatives for every staff-only table |
| `130_status_bypass` | The reviewed function list |
| `140_approval` | Blocker order, and reject or send back cancelling a request |
| `150_posting` | `request_posting` |
| `160`, `170` (bank) | Staff-only checks |
| Unit | The MFA roles in config; role helpers |
| e2e | `globalSetup` resets the new seed budget holder's two-step setup |

A new database test, **`180_department_approval`**, covers every rule above, including a budget holder
trying every other table and function, other tenants, and the URL of an invoice not assigned to them.
- **Integration:** the request, then the email job, then the outbox row (link, number and supplier only).
- **e2e:**
  - AP sends for approval;
  - the budget holder enrols in two-step verification, sees only their invoice, can't open the AP queue or
    another invoice, approves with a comment;
  - AP posts;
  - a rejection without a comment is refused.

## Order of work, each with its tests

1. Migration 0029 (enum value), then 0030:
   - tables;
   - policies and functions;
   - database test 180 and the changed tests.
2. Role allow-lists and routing (before the role can be granted to anyone).
3. The sending interface and outbox, with `/dev/outbox`.
4. The portal, the AP screens and the budget-holder admin page.
5. Integration and e2e tests. Then the full suite and a report.

## Questions for you

1. **Who a request goes to:** a named budget holder, with the department as a label (proposed), or a
   department where any of its members can decide?
2. **A rejection:** back to AP as needs review with the reason, so AP decides what next (proposed), or the
   invoice rejected outright?
3. **After a department approval:** AP clicks "Post to Xero" (proposed), or it posts automatically?
4. **What a budget holder can read:** accept that they could read every column of their own invoices
   through the API (check results, coding; never bank details), or a narrower portal-only read function?
5. **Editing while a request is pending:** refused until the request is cancelled (proposed)?
6. **Who can send for approval:** admins and approvers (proposed)?
7. **Inviting budget holders:** admins invite by email through Supabase's invitation (proposed)? In
   production that email needs custom SMTP, set in stage D.
8. **Which emails:** to the budget holder when a request arrives, and to the requester on a decision
   (proposed)? A cancellation notice too? Reminders are deferred.
9. **The development outbox:** a database outbox with a `/dev/outbox` page (proposed: the same table is the
   production send queue), or Supabase's local Mailpit?
10. **The seed:** a budget holder `budget@hartley-webb.example.test` in department "Marketing" for
    development and tests?
