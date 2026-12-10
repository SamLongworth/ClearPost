"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { removeBudgetHolder } from "@/lib/approvals/removal";
import { canWrite, isAdmin } from "@/lib/auth/roles";
import { inviteBudgetHolder } from "@/lib/invitations/budgetHolder";
import { runWorker } from "@/lib/jobs/queue";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireModule } from "@/lib/tenancy/entitlements";
import { ACTION_MAX_DURATION_S, functionEndsAt } from "@/lib/jobs/durations";

export type ActionState = { ok?: string; error?: string };
/** Kept for the invite form. */
export type InviteState = ActionState;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The database's own plain-English messages for these codes; anything else gets a generic message.
const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);
const dbError = (e: { code?: string; message: string }, fallback: string): ActionState => ({ error: e.code && OUR_CODES.has(e.code) ? e.message : fallback });
const sendQueuedEmails = (startedAt: number) => after(() => runWorker(createServiceClient(), { workerId: "after-approval-action", budgetMs: 30_000, endsAt: functionEndsAt(startedAt, ACTION_MAX_DURATION_S) }).then(() => undefined));

/** An admin invites a budget holder. The database authorises it (admin, two-step verified) and audits it. */
export async function inviteBudgetHolderAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can invite budget holders." };
  const email = String(form.get("email") ?? "");
  const result = await inviteBudgetHolder(await createClient(), createServiceClient(), {
    tenantId: ctx.tenant.id,
    tenantName: ctx.tenant.name,
    email,
    name: String(form.get("name") ?? ""),
    department: String(form.get("department") ?? ""),
  });
  if ("error" in result) return { error: result.error };
  revalidatePath("/settings/budget-holders");
  return { ok: `Invitation sent to ${email.trim().toLowerCase()}.` };
}

/**
 * AP sends an invoice to a budget holder, chosen from the list, with an optional note (shown in the portal,
 * never in the email). The database checks everything: role, two-step verification, the invoice's state,
 * that the person is a budget holder in that department, and that they did not upload, code or verify it.
 */
export async function sendForApprovalAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!canWrite(ctx.role)) return { error: "Only admins and approvers can send invoices for approval." };
  const invoiceId = String(form.get("invoiceId") ?? "");
  const [assignee, department] = String(form.get("holder") ?? "").split(":");
  if (!UUID.test(invoiceId)) return { error: "Invalid request." };
  if (!UUID.test(assignee ?? "") || !UUID.test(department ?? "")) return { error: "Choose a budget holder." };
  const note = String(form.get("note") ?? "").trim();
  const { error } = await (await createClient()).rpc("request_department_approval", { p_invoice: invoiceId, p_assignee: assignee, p_department: department, p_note: note || null });
  if (error) return dbError(error, "Could not send the invoice for approval. Try again.");
  sendQueuedEmails(startedAt);
  revalidatePath(`/review-queue/${invoiceId}`);
  revalidatePath("/review-queue");
  return { ok: "Sent for approval. The budget holder has been emailed." };
}

/** The requester or an admin cancels a pending request, with a comment. The budget holder is told. */
export async function cancelRequestAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!canWrite(ctx.role)) return { error: "Only admins and approvers can cancel a request." };
  const requestId = String(form.get("requestId") ?? "");
  const invoiceId = String(form.get("invoiceId") ?? "");
  if (!UUID.test(requestId) || !UUID.test(invoiceId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("cancel_department_request", { p_request: requestId, p_comment: String(form.get("comment") ?? "") });
  if (error) return dbError(error, "Could not cancel the request. Try again.");
  sendQueuedEmails(startedAt);
  revalidatePath(`/review-queue/${invoiceId}`);
  revalidatePath("/review-queue");
  return { ok: "Request cancelled. The budget holder has been told." };
}

/** An admin removes a budget holder: access ends at once, their pending requests are handled (lib/approvals/removal.ts). */
export async function removeBudgetHolderAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can remove budget holders." };
  const userId = String(form.get("userId") ?? "");
  if (!UUID.test(userId)) return { error: "Invalid request." };
  const result = await removeBudgetHolder(await createClient(), createServiceClient(), ctx.tenant.id, userId);
  if ("error" in result) return { error: result.error };
  sendQueuedEmails(startedAt);
  revalidatePath("/settings/budget-holders");
  revalidatePath("/review-queue");
  return { ok: "Removed. Their pending requests were cancelled and those invoices are back in the review queue." };
}

/** An admin moves a budget holder to a department (a label; who can see what does not change). */
export async function changeDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can change departments." };
  const userId = String(form.get("userId") ?? "");
  if (!UUID.test(userId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("set_budget_holder_department", { p_tenant: ctx.tenant.id, p_user: userId, p_department: String(form.get("department") ?? "") });
  if (error) return dbError(error, "Could not change the department. Try again.");
  revalidatePath("/settings/budget-holders");
  return { ok: "Department changed." };
}

/** An admin renames a department (a label; who can see what does not change). */
export async function renameDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can rename departments." };
  const departmentId = String(form.get("departmentId") ?? "");
  if (!UUID.test(departmentId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("rename_department", { p_department: departmentId, p_name: String(form.get("name") ?? "") });
  if (error) return dbError(error, "Could not rename the department. Try again.");
  revalidatePath("/settings/budget-holders");
  revalidatePath("/review-queue");
  return { ok: "Department renamed." };
}
