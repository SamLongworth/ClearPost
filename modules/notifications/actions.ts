"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { KIND_ROLES, NOTIFICATION_KINDS, type NotificationKind } from "./notify";

/**
 * Turns one kind of optional email on or off for the signed-in person, in their current organisation. Written
 * through their own session: row-level security allows only their own rows, as staff, with two-step
 * verification (migration 0041).
 */
export async function setNotification(form: FormData): Promise<void> {
  const ctx = await getShellContext();
  const kind = String(form.get("kind") ?? "") as NotificationKind;
  const enabled = form.get("enabled") === "on";
  if (!NOTIFICATION_KINDS.includes(kind)) return;
  if (!(KIND_ROLES[kind] as string[]).includes(ctx.role)) return;
  const supabase = await createClient();
  const now = new Date().toISOString();
  // Update first: users may change only `enabled` (and its time) on an existing row, so an upsert, which would
  // rewrite the key columns too, is refused by the database. No row yet: insert it.
  const { data: updated, error } = await supabase
    .from("notification_preferences")
    .update({ enabled, updated_at: now })
    .eq("user_id", ctx.user.id)
    .eq("tenant_id", ctx.tenant.id)
    .eq("kind", kind)
    .select("kind");
  if (error) throw new Error("Could not save the notification setting.");
  if (!updated?.length) {
    const { error: insertError } = await supabase.from("notification_preferences").insert({ user_id: ctx.user.id, tenant_id: ctx.tenant.id, kind, enabled, updated_at: now });
    if (insertError) throw new Error("Could not save the notification setting.");
  }
  revalidatePath("/settings/notifications");
}
