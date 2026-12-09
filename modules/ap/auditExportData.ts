import "server-only";
import { arrivalText } from "./detail";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordUserEvent } from "@/lib/audit";
import { isStaffRole } from "@/lib/auth/roles";
import { formatAmount, formatDateTime, formatMoney, londonToday } from "@/lib/format";
import { auditCsv, buildExportRows, exportFileName, type CommentSource, type ExportEvent, type ExportHeader, type ExportRow, type Person } from "./auditExport";
import { STATUS_DISPLAY, type InvoiceStatus } from "./status";

/*
  Loads one invoice's audit trail for export, entirely through the SIGNED-IN USER's own Supabase session: row-
  level security and can_view_invoice() decide what is visible, and two-step verification is required by the
  database's own policies. No service role, and no new way into the data: the same tables and functions the
  invoice screen reads. Returns null when this person may not export it (another organisation's invoice, a
  budget holder, a missing invoice), so the routes answer "not found" without saying which.
*/

export type AuditExport = { tenantId: string; invoiceId: string; header: ExportHeader; rows: ExportRow[]; fileName: string };

const ROLE_WORDS: Record<string, string> = { admin: "admin", approver: "approver", viewer: "viewer", budget_holder: "budget holder" };

export async function loadAuditExport(supabase: SupabaseClient, invoiceId: string, now: Date = new Date()): Promise<AuditExport | null> {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return null;

  const { data: inv } = await supabase
    .from("invoices")
    .select("id, tenant_id, supplier_name_raw, invoice_number, gross, currency, status, source, received_at, uploaded_by, inbound_message_id")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!inv) return null;
  const tenantId = inv.tenant_id as string;

  // Staff only: the person's own membership in this invoice's organisation (budget holders never export).
  const { data: mine } = await supabase.from("memberships").select("role").eq("tenant_id", tenantId).eq("user_id", uid).maybeSingle();
  if (!mine || !isStaffRole(mine.role)) return null;

  const [tenant, events, names, approvers, holders, comments] = await Promise.all([
    supabase.from("tenants").select("is_sample").eq("id", tenantId).maybeSingle(),
    supabase.from("invoice_events").select("created_at, event_type, actor_type, actor_id, detail").eq("invoice_id", invoiceId).eq("tenant_id", tenantId).order("created_at").order("id"),
    supabase.rpc("tenant_member_names", { p_tenant: tenantId }),
    supabase.rpc("tenant_approvers", { p_tenant: tenantId }),
    supabase.rpc("tenant_budget_holders", { p_tenant: tenantId }),
    loadCommentSources(supabase, tenantId, invoiceId),
  ]);
  if (events.error) return null;

  // Names and roles, from the same lists the screens use: admins and approvers (with their role), budget
  // holders, and everyone else in the organisation is a viewer.
  const people = new Map<string, Person>();
  const roleOf = new Map<string, string>();
  for (const a of (approvers.data ?? []) as { user_id: string; role: string }[]) roleOf.set(a.user_id, ROLE_WORDS[a.role] ?? a.role);
  for (const h of (holders.data ?? []) as { user_id: string }[]) roleOf.set(h.user_id, "budget holder");
  for (const n of (names.data ?? []) as { user_id: string; full_name: string }[]) people.set(n.user_id, { name: n.full_name, role: roleOf.get(n.user_id) ?? "viewer" });
  const me = people.get(uid) ?? { name: auth.user?.email ?? "You", role: ROLE_WORDS[mine.role as string] ?? String(mine.role) };
  people.set(uid, { name: me.name, role: ROLE_WORDS[mine.role as string] ?? me.role });

  const evs = (events.data ?? []) as ExportEvent[];
  const sender = inv.inbound_message_id
    ? (((await supabase.from("inbound_messages").select("from_address").eq("id", inv.inbound_message_id as string).eq("tenant_id", tenantId).maybeSingle()).data?.from_address as string | null) ?? null)
    : null;
  const uploader = inv.uploaded_by ? (people.get(inv.uploaded_by as string)?.name ?? null) : null;

  const status = inv.status as InvoiceStatus;
  const gross = inv.gross as number | string | null;
  const currency = inv.currency as string | null;
  const amount = gross === null || gross === undefined ? "Not read" : currency && currency !== "GBP" ? `${formatAmount(gross)} ${currency}` : formatMoney(gross);
  const header: ExportHeader = {
    supplier: (inv.supplier_name_raw as string | null) ?? "Unknown supplier",
    invoiceNumber: (inv.invoice_number as string | null) ?? "No number",
    amount,
    status: STATUS_DISPLAY[status]?.label ?? status,
    arrived: arrivalText({ source: inv.source as string | null, receivedAt: inv.received_at as string, uploader, from: sender }, formatDateTime),
    exportedBy: `${me.name} (${people.get(uid)?.role ?? me.role})`,
    exportedAtUtc: now.toISOString(),
    exportedAtLondon: formatDateTime(now),
    sample: (tenant.data as { is_sample?: boolean } | null)?.is_sample === true,
  };
  return {
    tenantId,
    invoiceId,
    header,
    rows: buildExportRows(evs, people, comments, formatDateTime),
    fileName: exportFileName(inv.invoice_number as string | null, londonToday(now)),
  };
}

export const exportCsv = (e: AuditExport) => auditCsv(e.header, e.rows);

/**
 * Every comment and note typed with a decision on this invoice, from the append-only tables that keep each
 * one in full, with the event it belongs to. Read with the user's own session (the same rules as the invoice).
 */
export async function loadCommentSources(supabase: SupabaseClient, tenantId: string, invoiceId: string): Promise<CommentSource[]> {
  const [approvals, verifications, requests, notes] = await Promise.all([
    supabase.from("invoice_approvals").select("approver_id, decision, comment, kind, created_at").eq("invoice_id", invoiceId).eq("tenant_id", tenantId),
    supabase.from("bank_verifications").select("verified_by, note, created_at").eq("invoice_id", invoiceId).eq("tenant_id", tenantId),
    supabase.from("approval_requests").select("requested_by, note, created_at, state, decision_comment, decided_at").eq("invoice_id", invoiceId).eq("tenant_id", tenantId),
    supabase.from("invoice_notes").select("kind, author_id, body, created_at").eq("invoice_id", invoiceId).eq("tenant_id", tenantId),
  ]);
  const out: CommentSource[] = [];
  for (const a of (approvals.data ?? []) as { approver_id: string; decision: string; comment: string | null; kind: string; created_at: string }[]) {
    if (!a.comment) continue;
    const type = a.kind === "department" ? (a.decision === "approved" ? "invoice.department_approved" : "invoice.department_rejected") : a.decision === "approved" ? "invoice.approved" : "invoice.rejected";
    out.push({ eventTypes: [type], actorId: a.approver_id, at: a.created_at, text: a.comment });
  }
  for (const v of (verifications.data ?? []) as { verified_by: string; note: string; created_at: string }[]) {
    out.push({ eventTypes: ["invoice.bank_verified"], actorId: v.verified_by, at: v.created_at, text: v.note });
  }
  for (const r of (requests.data ?? []) as { requested_by: string; note: string | null; created_at: string; state: string; decision_comment: string | null; decided_at: string | null }[]) {
    if (r.note) out.push({ eventTypes: ["invoice.approval_requested"], actorId: r.requested_by, at: r.created_at, text: r.note });
    if (r.state === "cancelled" && r.decision_comment && r.decided_at) out.push({ eventTypes: ["invoice.approval_request_cancelled"], actorId: null, at: r.decided_at, text: r.decision_comment });
  }
  for (const n of (notes.data ?? []) as { kind: string; author_id: string | null; body: string; created_at: string }[]) {
    out.push({ eventTypes: [n.kind === "hold" ? "invoice.held" : "invoice.sent_back"], actorId: n.author_id, at: n.created_at, text: n.body });
  }
  return out;
}

/** Records the export on the invoice's own trail, through log_event() with the user's session. */
export async function recordExport(supabase: SupabaseClient, e: AuditExport, format: "csv" | "print"): Promise<void> {
  // The database writes the summary itself from the format; this text is only a placeholder.
  await recordUserEvent(supabase, { tenantId: e.tenantId, invoiceId: e.invoiceId, type: "invoice.audit_exported", detail: { summary: "Audit trail exported", format } });
}
