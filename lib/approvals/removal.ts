import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/*
  Removing a budget holder (founder's addition 2, 2026-12-02).
    1. The database does the removal as the signed-in admin (two-step verified): remove_budget_holder()
       cancels their pending requests (audited, cancellation emails queued), returns those invoices to AP as
       needs review with the reason, and deletes their membership and department. From that moment every
       policy and portal function refuses them, even with a session that has not expired yet.
    2. The server then stops the account signing in again, if it belongs to no other organisation (a ban, so
       sign-in and session refresh are refused). Their user record is kept: the audit trail refers to it.
*/

export type RemoveResult = { ok: true; signInBlocked: boolean } | { error: string };

const OUR_CODES = new Set(["42501", "22023", "22001", "28000"]);
/** About a hundred years: Supabase's way of saying "until lifted". */
export const BAN_DURATION = "876000h";

export async function removeBudgetHolder(userClient: SupabaseClient, service: SupabaseClient, tenantId: string, userId: string): Promise<RemoveResult> {
  const { error } = await userClient.rpc("remove_budget_holder", { p_tenant: tenantId, p_user: userId });
  if (error) return { error: error.code && OUR_CODES.has(error.code) ? error.message : "Could not remove the budget holder. Try again." };

  const { data: others, error: memErr } = await service.from("memberships").select("tenant_id").eq("user_id", userId).limit(1);
  if (memErr) return { ok: true, signInBlocked: false };
  if (others && others.length > 0) return { ok: true, signInBlocked: false }; // still a member elsewhere
  const { error: banErr } = await service.auth.admin.updateUserById(userId, { ban_duration: BAN_DURATION });
  return { ok: true, signInBlocked: !banErr };
}
