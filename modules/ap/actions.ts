"use server";

import { canWrite } from "@/lib/auth/roles";
import { revalidatePath } from "next/cache";
import { allowedNominals } from "@/lib/checks/coding";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { CODING_EDITABLE } from "./detail";
import type { InvoiceStatus } from "./status";

export type CodingState = { ok?: boolean; error?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A person changes the coding of an invoice: the nominal code, the header tax rate and the cost centre.
 * Everything runs as the signed-in user, so the database decides who may do it (admins and approvers, with
 * two-step verification) and the status guard still applies; this never changes a status. The choices are
 * checked against the tenant's own chart, tax rates and tracking options, and the change is audited.
 */
export async function saveCoding(_prev: CodingState, form: FormData): Promise<CodingState> {
  const ctx = await requireModule("ap");
  if (!canWrite(ctx.role)) return { error: "Only admins and approvers can change coding." };
  const invoiceId = String(form.get("invoiceId") ?? "");
  const nominal = String(form.get("nominal") ?? "");
  const taxType = String(form.get("taxType") ?? "");
  const costCentre = String(form.get("costCentre") ?? "");
  if (!UUID.test(invoiceId)) return { error: "Invalid request." };

  const supabase = await createClient();
  const [{ data: inv }, { data: chart }, { data: rates }, { data: tracking }] = await Promise.all([
    supabase.from("invoices").select("id, status, nominal_suggested, tax_type_suggested, tracking_suggested").eq("id", invoiceId).eq("tenant_id", ctx.tenant.id).maybeSingle(),
    supabase.from("nominal_accounts").select("code, name, class, status, tax_type").eq("tenant_id", ctx.tenant.id),
    supabase.from("tax_rates").select("tax_type, status, can_apply_to_expenses").eq("tenant_id", ctx.tenant.id),
    supabase.from("tracking_options").select("id, category_name, option_name, option_status").eq("tenant_id", ctx.tenant.id),
  ]);
  if (!inv) return { error: "Invoice not found." };
  if (!CODING_EDITABLE.includes(inv.status as InvoiceStatus)) return { error: "This invoice can no longer be recoded." };

  const allowed = allowedNominals((chart ?? []).filter((a) => a.code).map((a) => ({ code: a.code as string, name: a.name, class: a.class, status: a.status, taxType: a.tax_type })));
  if (!allowed.includes(nominal)) return { error: "Choose an active expense account." };
  const validTax = (rates ?? []).some((r) => r.tax_type === taxType && r.status === "ACTIVE" && r.can_apply_to_expenses !== false);
  if (taxType && !validTax) return { error: "Choose a tax rate for expenses." };
  const option = costCentre ? (tracking ?? []).find((t) => t.id === costCentre && t.option_status === "ACTIVE") : null;
  if (costCentre && !option) return { error: "Choose an active cost centre." };
  const trackingValue = option ? { category: option.category_name, option: option.option_name } : null;

  const { error: invError } = await supabase
    .from("invoices")
    .update({ nominal_suggested: nominal, tax_type_suggested: taxType || null, tracking_suggested: trackingValue })
    .eq("id", invoiceId)
    .eq("tenant_id", ctx.tenant.id);
  if (invError) return { error: "Could not save the coding." };
  // Lines take the nominal code and cost centre. Their tax types stay as code chose them from each line's VAT rate.
  const { error: lineError } = await supabase.from("invoice_lines").update({ nominal, tracking: trackingValue }).eq("invoice_id", invoiceId).eq("tenant_id", ctx.tenant.id);
  if (lineError) return { error: "Could not save the line coding." };

  await supabase.rpc("log_event", {
    p_tenant: ctx.tenant.id,
    p_invoice: invoiceId,
    p_event_type: "invoice.coding_changed",
    p_detail: {
      summary: `Coding changed to ${nominal}${taxType ? `, ${taxType}` : ""}${trackingValue ? `, ${trackingValue.option}` : ""}`,
      nominal,
      previous_nominal: inv.nominal_suggested,
      tax_type: taxType || null,
    },
  });
  revalidatePath(`/review-queue/${invoiceId}`);
  return { ok: true };
}
