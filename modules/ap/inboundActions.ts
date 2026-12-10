"use server";

import { canWrite } from "@/lib/auth/roles";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Acknowledge an emailed-invoice alert, as the signed-in user (RLS: admins and approvers, two-step verified). */
export async function acknowledgeInboundAlert(form: FormData): Promise<void> {
  const ctx = await requireModule("ap");
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id) || !canWrite(ctx.role)) return;
  const supabase = await createClient();
  await supabase
    .from("inbound_messages")
    .update({ alert_acknowledged_at: new Date().toISOString(), alert_acknowledged_by: ctx.user.id })
    .eq("id", id)
    .eq("tenant_id", ctx.tenant.id);
  revalidatePath("/review-queue");
}
