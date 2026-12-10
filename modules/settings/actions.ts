"use server";

import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { parseOrgSettings } from "./orgSettings";

export type OrgSettingsState = { ok?: string; error?: string };

/**
 * Saves the organisation's settings, as the signed-in admin. The database allows it only for admins with
 * two-step verification, enforces the bounds, and writes "Settings changed" to the audit trail (migration 0042).
 */
export async function saveOrgSettings(_prev: OrgSettingsState, form: FormData): Promise<OrgSettingsState> {
  const ctx = await getShellContext();
  if (!isAdmin(ctx.role)) return { error: "Only an admin can change these settings." };
  const parsed = parseOrgSettings(form.get("retentionDays"), form.get("readyConfidence"));
  if (!parsed.ok) return { error: parsed.error };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_settings")
    .update({ retention_days: parsed.retentionDays, auto_ready_confidence: parsed.readyConfidence })
    .eq("tenant_id", ctx.tenant.id)
    .select("tenant_id");
  if (error || !data?.length) return { error: "Could not save the settings. Try again." };
  revalidatePath("/settings/organisation");
  return { ok: "Saved. The change is recorded in the activity log." };
}
