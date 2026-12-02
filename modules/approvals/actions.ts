"use server";

import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/auth/roles";
import { inviteBudgetHolder } from "@/lib/invitations/budgetHolder";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getShellContext } from "@/lib/tenancy/context";

export type InviteState = { ok?: string; error?: string };

/** An admin invites a budget holder. The database authorises it (admin, two-step verified) and audits it. */
export async function inviteBudgetHolderAction(_prev: InviteState, form: FormData): Promise<InviteState> {
  const ctx = await getShellContext();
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
