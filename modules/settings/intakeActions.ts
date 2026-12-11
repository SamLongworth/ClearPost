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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OUR_MESSAGES = new Set(["Only an admin can restore a dropped document.", "This document was not dropped."]);

/** Restores a dropped document (restore_dropped_invoice: admins with two-step verification, within 30 days, audited). */
export async function restoreDropped(_prev: IntakeState, form: FormData): Promise<IntakeState> {
  const ctx = await requireModule("ap");
  if (!isAdmin(ctx.role)) return { error: "Only an admin can restore a dropped document." };
  const invoiceId = String(form.get("invoiceId") ?? "");
  if (!UUID.test(invoiceId)) return { error: "Invalid request." };
  const { error } = await (await createClient()).rpc("restore_dropped_invoice", { p_invoice: invoiceId });
  if (error) {
    const known = OUR_MESSAGES.has(error.message) || error.message.startsWith("This document's file has been deleted");
    return { error: known ? error.message : "Could not restore it. Try again." };
  }
  // Nothing is revalidated: the row stays with its confirmation until the next visit (revalidating any path from an
  // action refreshes the current page), and the review queue is read fresh on every visit anyway.
  return { ok: "Restored. It is being read as an invoice and will appear in the review queue shortly." };
}
