"use server";

import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";

export type IntakeState = { ok?: string; error?: string };

/** Replaces the organisation's intake address (rotate_inbound_token: admins with two-step verification, audited). */
export async function newIntakeAddress(_prev: IntakeState): Promise<IntakeState> {
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can change the address." };
  const { error } = await (await createClient()).rpc("rotate_inbound_token", { p_tenant: ctx.tenant.id });
  if (error) return { error: "Could not change the address. Try again." };
  revalidatePath("/settings/email-intake");
  return { ok: "Done. Update your forwarding rules and anyone who emails invoices to the new address." };
}
