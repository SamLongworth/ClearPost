import { canWrite } from "@/lib/auth/roles";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClasses } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import { formatActivityTime, formatAmount, formatDate, formatDateTime, formatMoney, shortName } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { CodingForm } from "@/modules/ap/components/CodingForm";
import { DecisionPanel } from "@/modules/ap/components/DecisionPanel";
import { DepartmentApproval, type HolderOption, type RequestView } from "@/modules/approvals/components/DepartmentApproval";
import { departmentLabel } from "@/modules/approvals/labels";
import { COMMENT_NOT_KEPT, pairComments, type ExportEvent } from "@/modules/ap/auditExport";
import { loadCommentSources } from "@/modules/ap/auditExportData";
import { CODING_EDITABLE, approvalState, auditLine, detailChecks, extractedFields, queuePosition, type AuditEvent, type DetailInvoice } from "@/modules/ap/detail";
import { OPEN_STATUSES, STATUS_DISPLAY, type InvoiceStatus } from "@/modules/ap/status";

export const metadata: Metadata = { title: "Invoice" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULT_TONE = { pass: "ready", warn: "review", fail: "flagged", na: "neutral" } as const;

type Row = DetailInvoice & {
  id: string;
  error: string | null;
  checks: unknown;
  file_path: string | null;
  nominal_suggested: string | null;
  tax_type_suggested: string | null;
  tracking_suggested: { category?: string; option?: string } | null;
  coding_reason: string | null;
  assigned_approver_id: string | null;
  held_at: string | null;
  hold_note: string | null;
  approver_id: string | null;
  approved_at: string | null;
  post_requested_at: string | null;
  xero_invoice_id: string | null;
  posted_at: string | null;
  supplier_id: string | null;
  checked_at: string | null;
  uploaded_by: string | null;
  coded_by: string | null;
  bank_verified_by: string | null;
};

type RequestRow = { id: string; state: string; assignee: string; requested_by: string; department_id: string; note: string | null; decision_comment: string | null; decided_at: string | null; created_at: string };

type VerificationRow = { verified_by: string; method: string; note: string; display: string; state: string; created_at: string };

const METHOD_TEXT: Record<string, string> = { phone_known_number: "by phone, on a number already held", in_person: "in person", other: "another way" };

type PostingRow = { attempt: number; state: string; failure_reason: string | null; adopted: boolean; xero_document_id: string | null };

const POSTING_STATE: Record<string, string> = {
  queued: "Queued to post to Xero.",
  working: "Posting to Xero now.",
  created: "Draft bill created in Xero; attaching the document.",
  attached: "Draft bill created in Xero with the document attached.",
  done: "Posted to Xero as a draft bill with the document attached.",
  failed: "Posting to Xero failed.",
};

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await getShellContext();
  const supabase = await createClient();

  // Everything is read through the signed-in user's session: row-level security decides what they see.
  const canDecide = canWrite(ctx.role);
  const [{ data }, events, bank, chart, rates, tracking, queue, names, blocker, approvers, posting, xeroMessage, verification, deptRequest, departments, holders, commentSources] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, status, supplier_name_raw, invoice_number, invoice_date, due_date, currency, net, vat, gross, extraction, error, checks, file_path, nominal_suggested, tax_type_suggested, tracking_suggested, coding_reason, assigned_approver_id, held_at, hold_note, approver_id, approved_at, post_requested_at, xero_invoice_id, posted_at, supplier_id, checked_at, uploaded_by, coded_by, bank_verified_by")
      .eq("id", id)
      .eq("tenant_id", ctx.tenant.id)
      .maybeSingle(),
    supabase.from("invoice_events").select("created_at, event_type, actor_type, actor_id, detail").eq("invoice_id", id).eq("tenant_id", ctx.tenant.id).order("id"),
    supabase.from("invoice_bank_details").select("display").eq("invoice_id", id).maybeSingle(),
    supabase.from("nominal_accounts").select("code, name, class, status").eq("tenant_id", ctx.tenant.id).eq("status", "ACTIVE").eq("class", "EXPENSE").order("code"),
    supabase.from("tax_rates").select("tax_type, name, status, can_apply_to_expenses").eq("tenant_id", ctx.tenant.id).eq("status", "ACTIVE"),
    supabase.from("tracking_options").select("id, category_name, option_name, option_status").eq("tenant_id", ctx.tenant.id).eq("option_status", "ACTIVE").order("option_name"),
    supabase.from("invoices").select("id").eq("tenant_id", ctx.tenant.id).in("status", OPEN_STATUSES).order("received_at", { ascending: false }).limit(500),
    supabase.rpc("tenant_member_names", { p_tenant: ctx.tenant.id }),
    // Why this person cannot approve (null if they can), from the database's own rules.
    supabase.rpc("why_cannot_approve", { p_invoice: id }),
    supabase.rpc("tenant_approvers", { p_tenant: ctx.tenant.id }),
    supabase.from("xero_postings").select("attempt, state, failure_reason, adopted, xero_document_id").eq("invoice_id", id).eq("tenant_id", ctx.tenant.id).maybeSingle(),
    // Xero's own words: admins and approvers only (the database returns nothing to anyone else).
    canDecide ? supabase.rpc("posting_xero_message", { p_invoice: id }) : Promise.resolve({ data: null }),
    supabase.from("bank_verifications").select("verified_by, method, note, display, state, created_at").eq("invoice_id", id).eq("tenant_id", ctx.tenant.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    // Department approval: the latest request, department names (labels only) and the budget holders.
    supabase.from("approval_requests").select("id, state, assignee, requested_by, department_id, note, decision_comment, decided_at, created_at").eq("invoice_id", id).eq("tenant_id", ctx.tenant.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("departments").select("id, name").eq("tenant_id", ctx.tenant.id),
    supabase.rpc("tenant_budget_holders", { p_tenant: ctx.tenant.id }),
    // The comments and notes typed with decisions, kept in full; paired with their events exactly as the export does.
    loadCommentSources(supabase, ctx.tenant.id, id),
  ]);
  const inv = data as Row | null;
  if (!inv) notFound();

  const status = inv.status as InvoiceStatus;
  const { checks, label } = detailChecks(inv.checks);
  const fields = extractedFields(inv, bank.data?.display ?? null);
  const approval = approvalState(status, checks);
  const pos = queuePosition(((queue.data ?? []) as { id: string }[]).map((q) => q.id), id);
  const nameById = new Map(((names.data ?? []) as { user_id: string; full_name: string }[]).map((n) => [n.user_id, shortName(n.full_name)]));
  const auditEvents = (events.data ?? []) as (AuditEvent & { actor_id: string | null })[];
  const auditComments = pairComments(auditEvents as unknown as ExportEvent[], commentSources);
  const audit = auditEvents.map((e, i) => ({
    comment: auditComments[i],
    when: formatActivityTime(e.created_at),
    what: auditLine(e),
    who: e.actor_type === "user" && e.actor_id ? (nameById.get(e.actor_id) ?? "A user") : "Clearpost",
  }));
  const post = (posting.data ?? null) as PostingRow | null;
  const isOpen = status === "needs_review" || status === "ready" || status === "flagged";
  const nameOf = (uid: string | null) => (uid ? (nameById.get(uid) ?? "Someone") : null);
  const overrideNeeded = ctx.role === "admin" && inv.assigned_approver_id !== null && inv.assigned_approver_id !== ctx.user.id;
  const lastVerification = (verification.data ?? null) as VerificationRow | null;
  const deptName = new Map(((departments.data ?? []) as { id: string; name: string }[]).map((d) => [d.id, d.name]));
  const req = (deptRequest.data ?? null) as RequestRow | null;
  const reqLabel = req ? departmentLabel(req.state, deptName.get(req.department_id)) : null;
  const requestView: RequestView | null = req
    ? {
        id: req.id,
        state: req.state,
        label: reqLabel,
        summary: `Sent to ${nameOf(req.assignee) ?? "a budget holder"} (${deptName.get(req.department_id) ?? "a department"}) by ${nameOf(req.requested_by) ?? "someone"} on ${formatDateTime(req.created_at)}${req.state === "cancelled" ? ". Cancelled" : ""}${req.decided_at && req.state !== "pending" ? ` on ${formatDateTime(req.decided_at)}` : ""}.`,
        note: req.note,
        outcome: req.decision_comment ? `${req.state === "cancelled" ? "Reason" : "Comment"}: ${req.decision_comment}` : null,
        canCancel: canWrite(ctx.role) && (req.requested_by === ctx.user.id || ctx.role === "admin"),
      }
    : null;
  const pendingRequest = req?.state === "pending";
  const involved = new Map<string, string>();
  if (inv.uploaded_by) involved.set(inv.uploaded_by, "uploaded this invoice");
  if (inv.coded_by) involved.set(inv.coded_by, "coded this invoice");
  if (inv.bank_verified_by) involved.set(inv.bank_verified_by, "verified its bank details");
  const holderOptions: HolderOption[] = ((holders.data ?? []) as { user_id: string; full_name: string; departments: { id: string; name: string }[] }[]).flatMap((h) =>
    h.departments.map((d) => ({ value: `${h.user_id}:${d.id}`, label: `${shortName(h.full_name)} (${d.name})`, disabledReason: involved.get(h.user_id) ?? null })),
  );
  const sendBlocker = !canWrite(ctx.role)
    ? null
    : !(status === "ready" || status === "needs_review") || !inv.checked_at
      ? "Only an invoice awaiting approval, with its checks run, can be sent for approval."
      : inv.held_at
        ? "Release the hold before sending the invoice for approval."
        : null;
  const canSend = canWrite(ctx.role) && sendBlocker === null && !pendingRequest;
  // Offered when the bank check warned or failed; the database checks every rule again.
  const bankRaised = checks.some((c) => c.check === "bank" && (c.result === "fail" || c.result === "warn"));
  const verifyPending = lastVerification?.state === "pending";
  const xeroChanged = checks.some((c) => c.check === "bank" && c.result === "warn" && c.label === "Bank details changed in Xero");
  const xeroChange = !isOpen || !xeroChanged ? null : ctx.role === "admin" ? { allowed: true, reason: null } : { allowed: false, reason: "Only an admin can acknowledge a change of bank details." };
  const bankVerify =
    !isOpen || !(bankRaised || verifyPending)
      ? null
      : ctx.role !== "admin"
        ? { allowed: false, reason: "Only an admin can verify bank details." }
        : verifyPending
          ? { allowed: false, reason: "The verification is being applied and the checks are running again." }
          : !bank.data
            ? { allowed: false, reason: "No readable bank details on this invoice to verify." }
            : !inv.supplier_id
              ? { allowed: false, reason: "Link the supplier first: there is no supplier record to verify against." }
              : !inv.checked_at
                ? { allowed: false, reason: "The checks have not run yet." }
                : { allowed: true, reason: null };
  const ref = inv.invoice_number ?? "No number";
  // The current code is always shown, even if it is not (or no longer) an active expense account in the chart.
  const nominalOptions = ((chart.data ?? []) as { code: string | null; name: string }[]).filter((a) => a.code).map((a) => ({ value: a.code as string, label: `${a.code} ${a.name}` }));
  if (inv.nominal_suggested && !nominalOptions.some((o) => o.value === inv.nominal_suggested)) {
    nominalOptions.unshift({ value: inv.nominal_suggested, label: `${inv.nominal_suggested} (not an active expense account in your chart)` });
  }
  const currentCostCentre =inv.tracking_suggested?.option ? ((tracking.data ?? []).find((t) => t.option_name === inv.tracking_suggested?.option)?.id ?? null) : null;

  const amount = inv.gross === null || inv.gross === undefined ? "Not read" : inv.currency && inv.currency !== "GBP" ? `${formatAmount(inv.gross)} ${inv.currency}` : formatMoney(inv.gross);
  const navButton = "inline-flex size-8 items-center justify-center rounded-control border border-frame-line text-on-frame no-underline hover:bg-frame-hover hover:text-on-frame";

  return (
    <div className="flex flex-col">
      {/* The black header band: where you are, and the four facts that matter most. */}
      <nav aria-label="Invoice" className="bg-frame text-on-frame">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 text-[12px] sm:px-8">
          <Link href="/review-queue" className="font-medium text-on-frame-muted no-underline hover:text-on-frame hover:underline">
            Review queue
          </Link>
          <span className="text-on-frame-muted" aria-hidden="true">
            /
          </span>
          <span className="font-mono text-on-frame">{ref}</span>
          <div className="ml-auto flex items-center gap-2">
            {pos.index > 0 && <span className="mr-1 tabular-nums text-on-frame-muted">{`${pos.index} of ${pos.total}`}</span>}
            {pos.prev ? (
              <Link href={`/review-queue/${pos.prev}`} aria-label="Previous invoice" className={navButton}>
                &#8249;
              </Link>
            ) : (
              <button type="button" aria-label="Previous invoice" disabled className={`${navButton} cursor-not-allowed text-on-frame-muted opacity-60`}>
                &#8249;
              </button>
            )}
            {pos.next ? (
              <Link href={`/review-queue/${pos.next}`} aria-label="Next invoice" className={navButton}>
                &#8250;
              </Link>
            ) : (
              <button type="button" aria-label="Next invoice" disabled className={`${navButton} cursor-not-allowed text-on-frame-muted opacity-60`}>
                &#8250;
              </button>
            )}
          </div>
        </div>
        <dl className="m-0 flex flex-wrap items-end gap-x-10 gap-y-4 px-4 pb-6 pt-3 sm:px-8">
          <div className="flex min-w-0 flex-col gap-1">
            <dt className="text-[12px] text-on-frame-muted">Supplier</dt>
            <dd className="m-0 truncate text-[24px] font-semibold leading-tight tracking-[-0.015em]">{inv.supplier_name_raw ?? "Unknown supplier"}</dd>
            {inv.supplier_name_raw && (
              <dd className="m-0">
                <Link href={`/review-queue?q=${encodeURIComponent(inv.supplier_name_raw)}`} className="text-[12px] text-on-frame-muted underline hover:text-on-frame">
                  All invoices from this supplier
                </Link>
              </dd>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-[12px] text-on-frame-muted">Amount</dt>
            <dd className="m-0 text-[24px] font-semibold leading-tight tracking-[-0.015em] tabular-nums">{amount}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-[12px] text-on-frame-muted">Due</dt>
            <dd className="m-0 text-[15px] font-medium leading-tight tabular-nums">{inv.due_date ? formatDate(inv.due_date) : "No due date"}</dd>
          </div>
          <div className="flex flex-col gap-1">
            <dt className="text-[12px] text-on-frame-muted">Status</dt>
            <dd className="m-0 flex flex-wrap gap-1.5">
              <Chip tone={STATUS_DISPLAY[status].tone}>{STATUS_DISPLAY[status].label}</Chip>
              {reqLabel && <Chip tone={reqLabel.tone}>{reqLabel.text}</Chip>}
            </dd>
          </div>
        </dl>
      </nav>

      <div className="flex flex-col gap-6 px-4 py-6 sm:px-8 lg:flex-row lg:items-start">
        <section aria-label="Extracted data and actions" className="flex min-w-0 flex-1 flex-col gap-4">
          {status === "flagged" && (
            <div role="alert" className="rounded-panel border border-flagged-line bg-flagged-bg px-4 py-3">
              <div className="font-semibold text-flagged-fg">{label ?? "Flagged"}</div>
              {inv.error && <div className="mt-1 leading-normal text-ink-secondary">{inv.error}</div>}
            </div>
          )}
          {status === "failed" && (
            <div role="alert" className="rounded-panel border border-flagged-line bg-flagged-bg px-4 py-3">
              <div className="font-semibold text-flagged-fg">Posting to Xero failed</div>
              <div className="mt-1 leading-normal text-ink-secondary">{post?.failure_reason ?? inv.error ?? "Retry, or send the invoice back to review."}</div>
            </div>
          )}
          {status === "needs_review" && inv.error && (
            <div role="status" className="rounded-panel border border-review-line bg-review-bg px-4 py-3">
              <div className="font-semibold text-review-fg">{label ?? "Needs review"}</div>
              <div className="mt-1 leading-normal text-ink-secondary">{inv.error}</div>
            </div>
          )}

          <div className="grid gap-4 xl:grid-cols-2 xl:items-start">
            <section aria-label="Extracted fields" className="rounded-panel border border-line bg-surface">
              <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Extracted fields</h2>
              <dl className="m-0">
                {fields.map((f) => (
                  <div key={f.label} className="flex items-center gap-3 border-t border-divider px-4 py-2 first:border-t-0">
                    <dt className="flex-[0_0_112px] text-muted">{f.label}</dt>
                    <dd className="m-0 min-w-0 flex-1 break-words font-medium tabular-nums">{f.value}</dd>
                    {f.conf !== null && (
                      <span className="text-[12px] tabular-nums text-muted" title="How sure the reading was (advisory; it never decides the status)">
                        {f.conf}%
                      </span>
                    )}
                  </div>
                ))}
              </dl>
            </section>

            <section aria-label="Checks" className="rounded-panel border border-line bg-surface">
              <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Checks</h2>
              {checks.length === 0 ? (
                <p className="m-0 px-4 py-3 text-muted">{status === "received" || status === "extracting" ? "The checks run once the document has been read." : "No checks have run."}</p>
              ) : (
                <ul className="m-0 list-none p-0">
                  {checks.map((c) => (
                    <li key={c.check} className="flex flex-col gap-1 border-t border-divider px-4 py-2.5 first:border-t-0">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-medium">{c.title}</span>
                        <Chip tone={RESULT_TONE[c.result]}>{c.resultLabel}</Chip>
                      </div>
                      {c.result !== "pass" && c.reason && <span className="text-[12px] leading-normal text-muted">{c.reason}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <CodingForm
            invoiceId={inv.id}
            editable={canWrite(ctx.role) && CODING_EDITABLE.includes(status)}
            nominal={inv.nominal_suggested}
            nominals={nominalOptions}
            reason={inv.coding_reason ?? (inv.nominal_suggested ? "No reason was recorded for this code." : null)}
            taxType={inv.tax_type_suggested}
            taxTypes={((rates.data ?? []) as { tax_type: string; name: string; can_apply_to_expenses: boolean | null }[]).filter((r) => r.can_apply_to_expenses !== false).map((r) => ({ value: r.tax_type, label: r.name }))}
            costCentre={currentCostCentre}
            costCentres={((tracking.data ?? []) as { id: string; category_name: string; option_name: string }[]).map((t) => ({ value: t.id, label: `${t.option_name} (${t.category_name})` }))}
          />

          {(inv.assigned_approver_id || inv.held_at || inv.approved_at || lastVerification) && (
            <section aria-label="Approval" className="flex flex-col gap-1 rounded-panel border border-line bg-surface px-4 py-3">
              {inv.approved_at && (
                <p className="m-0">
                  Approved by <span className="font-medium">{nameOf(inv.approver_id)}</span> on <span className="tabular-nums">{formatDateTime(inv.approved_at)}</span>
                  {inv.post_requested_at ? ". Posting to Xero requested." : "."}
                </p>
              )}
              {inv.assigned_approver_id && !inv.approved_at && (
                <p className="m-0">
                  Assigned for approval to <span className="font-medium">{nameOf(inv.assigned_approver_id)}</span>.
                </p>
              )}
              {lastVerification && (
                <p className="m-0">
                  Bank details ({lastVerification.display}) verified {METHOD_TEXT[lastVerification.method] ?? ""} by{" "}
                  <span className="font-medium">{nameOf(lastVerification.verified_by)}</span> on <span className="tabular-nums">{formatDateTime(lastVerification.created_at)}</span>:{" "}
                  {lastVerification.note}
                  {lastVerification.state === "pending" ? " (being applied; the checks are running again)" : lastVerification.state === "failed" ? " (could not be applied; verify again)" : ""}
                </p>
              )}
              {inv.held_at && (
                <p className="m-0 text-review-fg">
                  On hold since <span className="tabular-nums">{formatDateTime(inv.held_at)}</span>: {inv.hold_note}
                </p>
              )}
            </section>
          )}

          {post && (
            <section aria-label="Posting to Xero" className="flex flex-col gap-1 rounded-panel border border-line bg-surface px-4 py-3">
              <h2 className="m-0 text-[13px] font-semibold">Posting to Xero</h2>
              <p className="m-0">
                {POSTING_STATE[post.state] ?? "Posting to Xero."}
                {post.attempt > 1 ? ` Attempt ${post.attempt}.` : ""}
              </p>
              {inv.posted_at && (
                <p className="m-0 text-muted">
                  Posted on <span className="tabular-nums">{formatDateTime(inv.posted_at)}</span>.
                </p>
              )}
              {(status === "approved" || status === "posting") && inv.error && <p className="m-0 text-review-fg">{inv.error}</p>}
              {post.adopted && <p className="m-0 text-muted">An existing draft in Xero, created by Clearpost earlier, was used rather than a new one.</p>}
              {(post.xero_document_id ?? inv.xero_invoice_id) && (
                <p className="m-0 text-[12px] text-muted">
                  Xero document <span className="font-mono">{post.xero_document_id ?? inv.xero_invoice_id}</span>
                </p>
              )}
              {typeof xeroMessage.data === "string" && xeroMessage.data && (
                <div className="mt-1 rounded-control border border-line bg-surface-subtle px-2.5 py-2 text-[12px]">
                  <div className="font-medium">Xero said</div>
                  <div className="leading-normal text-ink-secondary">{xeroMessage.data}</div>
                </div>
              )}
            </section>
          )}

          {(requestView || canSend || (canWrite(ctx.role) && isOpen)) && (
            <DepartmentApproval invoiceId={inv.id} request={requestView} holders={holderOptions} canSend={canSend} sendBlocker={sendBlocker} />
          )}

          <section aria-label="Audit trail" className="rounded-panel border border-line bg-surface p-4">
            <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h2 className="m-0 text-[13px] font-semibold">Audit trail</h2>
              {/* Plain links, not prefetched: opening either one is recorded on this trail. */}
              <div className="ml-auto flex gap-2">
                <a href={`/api/invoices/${inv.id}/audit`} download className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
                  Download CSV
                </a>
                <a href={`/print/invoices/${inv.id}/audit`} target="_blank" rel="noopener" className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
                  Print view
                </a>
              </div>
            </div>
            {audit.length === 0 ? (
              <p className="m-0 text-muted">No events yet.</p>
            ) : (
              <ol className="m-0 flex list-none flex-col p-0">
                {audit.map((a, i) => (
                  <li key={i} className="flex gap-3.5 border-t border-divider py-1.5">
                    <span className="flex-[0_0_96px] tabular-nums text-muted">{a.when}</span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span>{a.what}</span>
                      {a.comment && <span className="whitespace-pre-wrap break-words text-[12px] text-ink-secondary">{a.comment === COMMENT_NOT_KEPT ? a.comment : `Comment: ${a.comment}`}</span>}
                    </span>
                    <span className="text-[12px] text-muted">{a.who}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </section>

        {/* The document stays in view while the fields and checks scroll beside it. */}
        <section aria-label="Invoice document" className="flex flex-col lg:sticky lg:top-4 lg:w-[540px] lg:shrink-0">
          <div className="flex justify-center rounded-panel border border-line bg-preview-bg p-4">
            {inv.file_path ? (
              <iframe
                // #toolbar=0 hides the browser's own PDF toolbar where it supports it (Chrome, Edge); others ignore it.
                src={`/api/invoices/${inv.id}/file#toolbar=0&navpanes=0&view=FitH`}
                title={`Invoice document ${ref}`}
                className="h-[70vh] w-full border border-preview-line bg-surface lg:h-[calc(100vh-11rem)]"
              />
            ) : (
              <p className="m-0 py-10 text-muted">No document stored for this invoice.</p>
            )}
          </div>
        </section>
      </div>

      {/* The action bar stays at the bottom of the window: the primary action, and why it is disabled when it is. */}
      <div className="border-t border-line bg-surface px-4 py-3 sm:sticky sm:bottom-0 sm:z-10 sm:px-8">
        <DecisionPanel
          invoiceId={inv.id}
          canDecide={canDecide}
          approveBlocker={isOpen ? ((blocker.data as string | null) ?? null) : approval.explanation}
          overrideNeeded={overrideNeeded}
          canSendBack={status === "ready"}
          failed={status === "failed"}
          onHold={inv.held_at ? { note: inv.hold_note } : null}
          open={isOpen}
          assignee={inv.assigned_approver_id}
          approvers={((approvers.data ?? []) as { user_id: string; full_name: string }[]).map((a) => ({ id: a.user_id, name: shortName(a.full_name) }))}
          bankVerify={bankVerify}
          xeroChange={xeroChange}
        />
      </div>
    </div>
  );
}
