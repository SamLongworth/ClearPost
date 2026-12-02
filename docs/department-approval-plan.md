# Department approver portal (phase 2): plan

**Status: approved by the founder on 2026-12-02 with the decisions below, which override anything else.**
Built first in Week 4, in the stages at the end, with a report after each. Before it, as a separate commit:
every role check in the app became an allow-list, and an unknown role is refused (commit b5679f2). It builds on
the phase 1 design in docs/week3-plan.md, sections 7 and 8.

## Decisions (2026-12-02)

1. **Who a request goes to.** A request goes to one named budget holder. The department is a label only.
2. **A rejection.** It goes back to AP as needs review, with the reason. AP decides whether to reject
   outright.
3. **After a department approval.** AP clicks "Approve and post" as normal, so their own approval still
   counts and segregation of duties applies. The department approval is recorded but does not approve the
   invoice by itself. Auto-posting after a department approval may become a tenant setting later. It is not
   built now.
4. **What budget holders can read.** Only through portal-only functions, which return what the portal screen
   needs: supplier, invoice number, dates, amounts, lines, the document and the check status. Never bank
   details, model confidence or internal fields. Budget holders have no direct table access.
5. **Editing.** It is refused while a request is pending, until the request is cancelled.
6. **Who can send for approval.** Admins and approvers. Nobody else.
7. **Inviting budget holders.**
   - Admins invite budget holders by email, through Supabase's invitation.
   - In development the invitation goes to the outbox. In production it needs custom SMTP (stage D).
   - Budget holders enrol in two-step verification at first sign-in.
8. **Emails.** Request arrived (to the budget holder), decision made (to the requester), and a cancellation
   notice (to the budget holder).
9. **Outbox.** A database outbox with /dev/outbox, which becomes the real send queue later. /dev/outbox must
   be unreachable outside development.
10. **Seed.** A budget holder, budget@hartley-webb.example.test, in a Marketing department, in the local seed
    only.
11. **The chatbot** is deferred and will be planned later.

## The flow

1. An admin or approver chooses **Send for approval** on an invoice awaiting approval. They pick a budget
   holder (shown with their department) and may add a note.
2. The budget holder gets an email containing **only a link, the invoice number and the supplier name**.
3. They sign in with two-step verification (enrolling at first sign-in) and land in the **portal**. They see
   only invoices sent to them.
4. They **approve** (comment optional) or **reject** (comment required), only in the portal. The link opens
   a page and never decides, and replying to the email does nothing.
5. The requester gets a "decision made" email. The invoice shows "Approved by Marketing" (or "Rejected by
   Marketing" with the reason, back in needs review).
6. AP approves and posts as normal. Their approval counts, with every segregation rule.

## Data (migrations 0029 and 0030)

0029 only adds the enum value: Postgres cannot use a new enum value in the transaction that adds it.

- **`membership_role` gains `budget_holder`.** There is one membership per user per tenant, so a budget
  holder can't also be AP staff there.
- **`departments`** (tenant, name) and **`department_members`** (department, user).
- **`approval_requests`:**
  - id, tenant, invoice, `requested_by`, `assignee`, `department_id`, `note`;
  - state: `pending`, `approved`, `rejected` or `cancelled`;
  - `decision_comment`, `decided_at`, `cancelled_by`, `created_at`.

  At most one pending request per invoice. Recorded fields are immutable, state moves only through the
  functions, and nothing is deleted.
- **`invoice_approvals`** records a department decision as `kind = 'department'` with its `request_id`. AP
  approvals stay `kind = 'ap'`, and only AP approvals approve the invoice.
- **`email_outbox`** (service role only):
  - template, recipient user and address, subject, text, link, related invoice and request;
  - state: `outbox` (development), `queued`, `sent` or `failed`, with times.

  An invitation's sign-in link is kept only until it is sent, or until it is opened in /dev/outbox in
  development, then blanked.

## Who sees what

- **`can_view_invoice(tenant, invoice)`** is the single rule for "may this user see this invoice":
  - AP staff with two-step verification: every invoice in their tenant, as now;
  - a budget holder with two-step verification: only invoices with a request assigned to them (pending or
    decided).
- **Table policies.** Every invoice table, and every table that today uses `is_member`, require
  `is_staff(tenant)` (an AP role). Budget holders therefore read no table directly, apart from their own
  membership row and their tenant's name.
- **The portal reads only through security definer functions,** which check `can_view_invoice`, the
  budget-holder role and the assignment:
  - `portal_requests()`: the caller's requests. For each: invoice number, supplier, invoice date, total,
    department, state, dates and the requester's name.
  - `portal_invoice(request)`: supplier name, invoice number, invoice and due dates, currency, net, VAT and
    total, the lines (description, quantity, unit price, net, VAT), the check status (overall status and each
    check's pass, warn, fail or not applicable, without reason texts), the requester's name and note, and the
    request's state and comments.
  - The document: a portal file route that checks `portal_can_open(request)`, then serves the file the same
    way as the AP route.
- **Never returned to a budget holder:** bank details or their masked display, check reasons, model
  confidence, extraction, coding source or reasons, cost, error text, Xero ids, other requests, other members.

## Database functions (two-step verified, audited, one transaction each)

| Function | Who | What |
| --- | --- | --- |
| `request_department_approval(invoice, assignee, department, note)` | admin, approver | Invoice awaiting approval with checks run and no pending request. The assignee is a budget holder in the tenant who did not upload, code or verify the bank details. Queues the email. |
| `cancel_department_request(request, comment)` | the requester or an admin | Pending only, comment required. Queues the cancellation notice. |
| `department_approve(request, comment)` | the assignee only | Pending; the invoice is still awaiting approval and not on hold. Records the department approval, and the invoice stays awaiting AP's approval. Queues the decision email. |
| `department_reject(request, comment)` | the assignee only | Comment required. The invoice goes back to needs review with the reason. Queues the decision email. |
| `invite_budget_holder(email, name, department)` | admin | Queues the invitation (the app creates the user and link with the service role, then sends it through the outbox). |
| `remove_budget_holder(user)` | admin | Removes the membership. Pending requests to them are cancelled, audited. |

**While a request is pending:**
- AP approval is refused ("Waiting for approval from Marketing");
- editing figures, supplier, coding or lines is refused (decision 5);
- AP rejecting or sending back cancels the request (audited).

**Segregation of duties.** Every phase 1 rule still applies to AP's own approval. A budget holder can never
give the AP approval (different role). The budget holder must not have uploaded, coded or verified the bank
details on that invoice.

**Audit events** (`log_event`'s deny list is extended, so users can't forge them):
- `invoice.approval_requested`, `invoice.approval_request_cancelled`;
- `invoice.department_approved`, `invoice.department_rejected`;
- `invoice.approval_email_queued` (system; records that an email was queued, never its content);
- `tenant.budget_holder_invited`, `tenant.budget_holder_removed`.

## Emails: one sending interface, a local outbox

- **`lib/email`: `sendEmail({ template, to, data })`.** Fixed templates:
  - invoice emails carry only the link, the invoice number and the supplier name;
  - the invitation carries only the organisation's name and the sign-in link.

  Unit tests assert that nothing else can appear, including amounts.
- **Transport `outbox`,** the only one until stage D: writes the message to `email_outbox` and sends nothing.
- **/dev/outbox** lists messages as the recipient would see them. It exists only when `NODE_ENV` is
  `development`. Outside that it returns 404 from the route, and the proxy blocks the path as well. Both are
  tested.
- **Sent by a job** (`email.send`) after the decision commits, so a failed send never undoes a decision.
- **Links** are `<APP_BASE_URL>/portal/<request id>`. They carry no token and open nothing without signing
  in.

## Screens

- **Portal** (`/portal`), with its own layout, no AP navigation, and the same design tokens:
  - a list of requests waiting for you, then decided ones;
  - a detail page with the document and the fields above, plus Approve (optional comment) and Reject
    (required comment), read-only once decided.
- **Two-step verification.** Budget holders enrol at first sign-in, and every session needs it.
- **AP invoice screen:**
  - "Send for approval": budget holder and department, optional note;
  - the Approval section shows the request, its state, comments and "Approved by Marketing";
  - "Cancel request".
- **Queue:** labels "Awaiting Marketing", "Approved by Marketing" and "Rejected by Marketing".
- **Admin "Budget holders" page:** invite, remove, departments.
- **Routing.** A budget holder always goes to `/portal`, and every AP page and API route refuses them
  (allow-lists, already in place).

## What existing code and tests change

**Database**
1. `can_view_invoice` gains the budget-holder branch. Every table policy on invoice tables and on
   `is_member` moves to `is_staff`:
   - the invoice tables: `invoices`, `invoice_lines`, `invoice_events`, `invoice_bank_details`,
     `invoice_approvals`, `bank_verifications`, `xero_postings`;
   - the others: `suppliers`, `supplier_bank_accounts`, `nominal_accounts`, `tax_rates`,
     `tracking_options`, `coding_rules`, `supplier_coding_history`, `connections`, `tenant_settings`,
     `module_entitlements`, `inbound_messages`, `ai_calls`.
2. **`tenant_member_names`** returns every member to any member today. For a budget holder, it returns only
   themselves and the people who sent them requests. **`tenant_approvers`** returns nothing to them. A new
   **`tenant_budget_holders`** serves AP's picker (staff only).
3. Decision rules:
   - `approval_blocker`: pending request;
   - `invoices_protect_decided` and `invoice_lines_record_coder`: frozen while pending;
   - `reject_invoice` and `send_back_to_review`: cancel a pending request;
   - `log_event`: the deny list.
4. Unchanged, pinned by tests: every `has_role` list omits `budget_holder`.

**App**
- The portal context (`getPortalContext`): role budget holder, two-step required.
- The shell sends budget holders to `/portal` instead of `/no-access`.
- The proxy keeps budget holders inside `/portal` (and `/mfa`, `/login`).

**Tests**

| Test | Change |
| --- | --- |
| `010`, `020` | The new tables |
| `030_roles` | The budget holder writes nothing |
| `070_mfa` | Two-step verification for budget holders |
| `100`, `110`, `120` | Budget-holder negatives on every staff table |
| `130` | The reviewed function list |
| `140` | Pending request in the blocker, reject and send back cancel it |
| `160`, `170` | Bank tables are staff-only |
| e2e `globalSetup` | Resets the seed budget holder's two-step setup |
| Unit | `roles.test.ts` gains the portal side |

A new database test, **`180_department_approval`**, covers every rule, including a budget holder trying every
table and function, other tenants' invoices, and a request not assigned to them.
- **Integration:** request, then email job, then outbox row (link, number and supplier only); invitation,
  then outbox, then the link blanked once sent.
- **e2e:**
  - AP sends for approval;
  - the budget holder enrols, sees only their invoice, can't reach the AP queue, another invoice or
    /dev/outbox, and approves with a comment;
  - AP approves and posts;
  - a rejection without a comment is refused;
  - /dev/outbox is 404 in a production build.

## Stages (report after each)

1. **Database:** migration 0029 (enum value), then 0030 (tables, policies, functions, portal read
   functions), with database test 180 and the changed tests.
2. **Email:** the sending interface, outbox, `email.send` job and /dev/outbox (development only), with tests.
   *Built 2026-12-02.* `lib/email` (templates, links, send), the `email.send` job and /dev/outbox.
   - Links open a page only: an id, no query, no action. Budget holders' emails link to
     `/portal/<request id>`. The "decision made" email goes to the AP requester, who cannot open the
     portal, so it links to `/review-queue/<invoice id>`.
   - /dev/outbox returned 404 from a real production build (`next start`), as well as in the unit tests.
3. **Portal and routing:** the portal context and routing, the portal screens and file route, and two-step
   enrolment at first sign-in.
   *Built 2026-12-02.*
   - **Invitations:** the invitation part of stage 4 came forward, so the browser journey could start from an
     invitation. An admin page, Settings › Budget holders, lets admins invite; removing people and managing
     departments are still stage 4.
   - **Accepting:** the invitation link opens a page with an Accept button. The one-time token is used only
     when the button is pressed, so a mail scanner opening the link cannot use it up. The person then sets a
     password and enrols in two-step verification. The token stays in the outbox until the invitation is
     accepted, then is removed. In production, stage D will also clear it once sent.
   - **/dev/outbox:** it is for AP staff only, even in development, so a budget holder is sent to the portal.
   - **Phone layout:** tested at 390px. The decision comes after the invoice details, so a phone user reads
     before deciding.
4. **AP side:** "Send for approval", request state, cancel, queue labels, and the Budget holders admin page
   with invitations.
   *Built 2026-12-02 (migration 0031), with the founder's additions:*
   - **Sending:** AP choose the budget holder from a list, with an optional note shown in the portal and never
     in the email.
   - **Removing a budget holder:** access ends at once, because the membership goes. Their pending requests
     are cancelled (audited, cancellation emails queued, and still sent to the removed person) and those
     invoices return to AP as needs review with the reason. Sign-in is blocked if they belong to no other
     organisation.
   - **Departments are labels:** rename one, or move a budget holder to another, without changing who sees
     what. Tested, including that `can_view_invoice` never refers to a department.
   - **Labels:** "Awaiting …", "Approved by …" and "Rejected by …" on the queue and the invoice screen, with
     a "Department approval" filter on the queue.
   - **Segregation:** someone who uploaded, coded or verified the invoice cannot be chosen (shown disabled with
     the reason), and it is checked again at decision time.
5. **Seed and tests:** the local budget holder, integration and e2e tests, then the full suite and a report.
