import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";
import { selectInChunks } from "@/lib/supabase/inChunks";

/**
 * An invoice a person sent back to review, or a budget holder rejected, waits for a person with that person's
 * reason on it (send_back_to_review and department_reject, migration 0030). Automatic re-checks leave it alone:
 * re-running the checks would replace the reason and could make it "ready" again (review Tier 1, finding 6).
 */
export const PERSONS_RETURN = /^(Sent back to review: |Rejected by )/;
export const isPersonsReturn = (error: string | null | undefined): boolean => typeof error === "string" && PERSONS_RETURN.test(error);

/** True if the invoice is currently waiting on a person's return (checked just before an automatic re-check). */
async function returnedByPerson(service: SupabaseClient, tenantId: string, id: string): Promise<boolean> {
  const { data, error } = await service.from("invoices").select("status, error").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new PersistenceError("the invoice", error.code, "load");
  return (data as { status?: string } | null)?.status === "needs_review" && isPersonsReturn((data as { error?: string | null } | null)?.error);
}

/*
  When a supplier's accounts on file change (a verification applied, a Xero sync change, an acknowledged
  Xero change), its open invoices that carry bank details are checked again, so none keeps a stale result.
  Open means awaiting approval (needs review, ready, flagged) and already checked. An invoice whose own bank
  verification is still being applied is left to that job. The checks themselves are the normal invoice.check
  job; nothing here decides a result.
*/

const RERUN = "The supplier's bank details on file changed, so the checks are running again.";

export async function recheckSupplierInvoices(
  service: SupabaseClient,
  tenantId: string,
  supplierId: string,
  cause: string,
  excludeInvoiceId: string | null = null,
): Promise<number> {
  const { data: open, error } = await service
    .from("invoices")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("supplier_id", supplierId)
    .in("status", ["needs_review", "ready", "flagged"])
    .not("checked_at", "is", null)
    .limit(1_000);
  if (error) throw new PersistenceError("the supplier's open invoices", error.code, "load");
  const ids = (open ?? []).map((r) => r.id as string).filter((id) => id !== excludeInvoiceId);
  if (!ids.length) return 0;

  const [withBank, pending] = await Promise.all([
    selectInChunks<{ invoice_id: string }>(ids, "bank details", (batch) => service.from("invoice_bank_details").select("invoice_id").eq("tenant_id", tenantId).in("invoice_id", batch)),
    selectInChunks<{ invoice_id: string }>(ids, "bank verifications", (batch) =>
      service.from("bank_verifications").select("invoice_id").eq("tenant_id", tenantId).eq("state", "pending").in("invoice_id", batch),
    ),
  ]);
  const skip = new Set(pending.map((p) => p.invoice_id));
  const targets = withBank.map((b) => b.invoice_id).filter((id) => !skip.has(id));

  let n = 0;
  for (const id of targets) {
    if (await returnedByPerson(service, tenantId, id)) continue;
    // Guarded: an invoice someone decided on meanwhile is left alone.
    const { data: reset, error: rErr } = await service
      .from("invoices")
      .update({ status: "needs_review", checked_at: null, error: RERUN })
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .in("status", ["needs_review", "ready", "flagged"])
      .not("checked_at", "is", null)
      .select("id");
    if (rErr) throw new PersistenceError("the invoice", rErr.code);
    if (!reset?.length) continue;
    await recordSystemEvent(service, { tenantId, invoiceId: id, type: "invoice.checks_rerun", detail: { summary: RERUN, cause: cause.split(":")[0] } });
    await enqueueJob(service, { tenantId, type: "invoice.check", payload: { invoiceId: id }, idempotencyKey: `invoice.check:${id}:recheck:${cause}` });
    n++;
  }
  return n;
}

const SUPPLIERS_UPDATED = "Suppliers were updated from Xero, so the checks are running again.";

/**
 * After a Xero sync: open invoices with no matched supplier are checked again, so an invoice from a supplier
 * just added in Xero stops showing "New supplier" without anyone touching it. Open means awaiting approval
 * (needs review, ready, flagged) and already checked. The coding already chosen is kept (the checks never
 * re-code an invoice that has a code), so this costs no AI. Returns how many were queued.
 */
export async function recheckUnmatchedInvoices(service: SupabaseClient, tenantId: string, cause: string): Promise<number> {
  const { data: open, error } = await service
    .from("invoices")
    .select("id")
    .eq("tenant_id", tenantId)
    .is("supplier_id", null)
    .is("discarded_at", null)
    .in("status", ["needs_review", "ready", "flagged"])
    .not("checked_at", "is", null)
    .limit(1_000);
  if (error) throw new PersistenceError("the unmatched invoices", error.code, "load");
  let n = 0;
  for (const { id } of (open ?? []) as { id: string }[]) {
    if (await returnedByPerson(service, tenantId, id)) continue;
    const { data: reset, error: rErr } = await service
      .from("invoices")
      .update({ status: "needs_review", checked_at: null, error: SUPPLIERS_UPDATED })
      .eq("id", id)
      .eq("tenant_id", tenantId)
      .is("supplier_id", null)
      .in("status", ["needs_review", "ready", "flagged"])
      .not("checked_at", "is", null)
      .select("id");
    if (rErr) throw new PersistenceError("the invoice", rErr.code);
    if (!reset?.length) continue;
    await recordSystemEvent(service, { tenantId, invoiceId: id, type: "invoice.checks_rerun", detail: { summary: SUPPLIERS_UPDATED, cause: "xero-sync" } });
    await enqueueJob(service, { tenantId, type: "invoice.check", payload: { invoiceId: id }, idempotencyKey: `invoice.check:${id}:recheck:${cause}` });
    n++;
  }
  return n;
}
