"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { runWorker } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { getPortalContext } from "@/lib/tenancy/portalContext";
import { ACTION_MAX_DURATION_S, functionEndsAt } from "@/lib/jobs/durations";

export type DecisionState = { ok?: string; error?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The database's own plain-English messages for these codes; anything else gets a generic message.
const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);

/**
 * A budget holder's decision: approve (comment optional) or reject (comment required). The database decides
 * everything (that this is their request, still pending, segregation of duties, two-step verification) and
 * records and audits it. This is the only way to decide: never a link.
 */
export async function decideRequest(_prev: DecisionState, form: FormData): Promise<DecisionState> {
  const startedAt = Date.now();
  await getPortalContext();
  const requestId = String(form.get("requestId") ?? "");
  const decision = String(form.get("decision") ?? "");
  const comment = String(form.get("comment") ?? "").trim();
  if (!UUID.test(requestId) || (decision !== "approve" && decision !== "reject")) return { error: "Invalid request." };
  if (decision === "reject" && !comment) return { error: "Add a comment saying why you are rejecting this invoice." };

  const supabase = await createClient();
  const res =
    decision === "approve"
      ? await supabase.rpc("department_approve", { p_request: requestId, p_comment: comment || null })
      : await supabase.rpc("department_reject", { p_request: requestId, p_comment: comment });
  if (res.error) return { error: res.error.code && OUR_CODES.has(res.error.code) ? res.error.message : "Could not save your decision. Try again." };
  // Send the decision email now, rather than waiting for the scheduled worker.
  after(() => runWorker(createServiceClient(), { workerId: "after-portal-decision", budgetMs: 30_000, endsAt: functionEndsAt(startedAt, ACTION_MAX_DURATION_S) }).then(() => undefined));
  revalidatePath(`/portal/${requestId}`);
  revalidatePath("/portal");
  return { ok: decision === "approve" ? "Approved. The accounts team has been told." : "Rejected. The accounts team has been told." };
}
