"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { runWorker } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { queueNotification } from "@/modules/notifications/notify";
import { ACTION_MAX_DURATION_S, functionEndsAt } from "@/lib/jobs/durations";

export type DecisionState = { ok?: string; error?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Our own plain-English messages from the decision functions; anything else gets a generic message.
const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);

const DONE: Record<string, string> = {
  approve: "Approved.",
  reject: "Rejected.",
  send_back: "Sent back to review.",
  hold: "On hold.",
  release: "Hold released.",
  assign: "Assignment saved.",
  retry: "Posting queued again.",
  verify_bank: "Bank details verified. The checks are running again.",
  ack_xero_bank: "Change acknowledged. The supplier's open invoices are being checked again.",
};

/** Decisions that leave work queued which should run straight away (see the end of decide). */
const WORKS_NOW: ReadonlySet<string> = new Set(["approve", "retry", "verify_bank", "ack_xero_bank", "assign"]);

/**
 * Every decision on an invoice: approve (and post), reject, send back, hold, release, assign, retry posting,
 * verify bank details, acknowledge a change of bank details in Xero. Each is one
 * database function, run as the signed-in user: the database checks the role, two-step verification,
 * segregation of duties and the invoice's state, and writes the audit event in the same transaction.
 * Nothing here decides anything; it only passes the request on and shows the database's answer.
 */
export async function decide(_prev: DecisionState, form: FormData): Promise<DecisionState> {
  const startedAt = Date.now();
  const ctx = await requireModule("ap"); // signed in, with a tenant and two-step verification, or redirected
  const action = String(form.get("action") ?? "");
  const invoiceId = String(form.get("invoiceId") ?? "");
  const text = String(form.get("text") ?? "").trim();
  if (!UUID.test(invoiceId) || !(action in DONE)) return { error: "Invalid request." };

  const supabase = await createClient();
  let res;
  switch (action) {
    case "approve":
      res = await supabase.rpc("approve_invoice", { p_invoice: invoiceId, p_comment: text || null, p_post: true });
      break;
    case "reject":
      res = await supabase.rpc("reject_invoice", { p_invoice: invoiceId, p_comment: text });
      break;
    case "send_back":
      res = await supabase.rpc("send_back_to_review", { p_invoice: invoiceId, p_comment: text });
      break;
    case "hold":
      res = await supabase.rpc("hold_invoice", { p_invoice: invoiceId, p_note: text });
      break;
    case "release":
      res = await supabase.rpc("release_hold", { p_invoice: invoiceId });
      break;
    case "retry":
      res = await supabase.rpc("retry_posting", { p_invoice: invoiceId });
      break;
    case "verify_bank":
      res = await supabase.rpc("verify_bank_details", { p_invoice: invoiceId, p_method: String(form.get("method") ?? ""), p_note: text, p_keep_existing: form.get("keepExisting") === "on" });
      break;
    case "ack_xero_bank":
      res = await supabase.rpc("acknowledge_xero_bank_change", { p_invoice: invoiceId });
      break;
    default: {
      const assignee = String(form.get("assignee") ?? "");
      if (assignee && !UUID.test(assignee)) return { error: "Invalid request." };
      res = await supabase.rpc("assign_invoice", { p_invoice: invoiceId, p_assignee: assignee || null });
    }
  }
  if (res.error) return { error: res.error.code && OUR_CODES.has(res.error.code) ? res.error.message : "Could not save the decision. Try again." };
  // Assigned to someone else: tell them by email (stage D), unless they have turned that off. The decision is
  // already saved, so a failure here only loses the email, never the assignment.
  const assignee = action === "assign" ? String(form.get("assignee") ?? "") : "";
  if (assignee && assignee !== ctx.user.id) {
    try {
      await queueNotification(createServiceClient(), { tenantId: ctx.tenant.id, kind: "invoice_assigned", key: `${invoiceId}:${assignee}:${Math.floor(Date.now() / 60_000)}`, payload: { invoiceId, assigneeId: assignee, actorId: ctx.user.id } });
    } catch {
      console.error("could not queue the assignment email");
    }
  }
  // Do the follow-up work now, rather than waiting for the scheduled worker (every ten minutes in production,
  // once a day on the free plan): re-run the checks after a bank verification or acknowledgement, and post an
  // approved invoice (or a retry) to Xero. Posting still obeys every rule in the posting job itself (the
  // server's posting switch, the demo-company rule, the tenant's live-posting switch); this only starts it sooner.
  if (WORKS_NOW.has(action)) after(() => runWorker(createServiceClient(), { workerId: `after-${action}`, budgetMs: 50_000, endsAt: functionEndsAt(startedAt, ACTION_MAX_DURATION_S) }).then(() => undefined));
  revalidatePath(`/review-queue/${invoiceId}`);
  revalidatePath("/review-queue");
  return { ok: DONE[action] };
}
