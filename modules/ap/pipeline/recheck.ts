import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { PersistenceError } from "@/lib/jobs/errors";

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

  const [{ data: withBank, error: bErr }, { data: pending, error: pErr }] = await Promise.all([
    service.from("invoice_bank_details").select("invoice_id").eq("tenant_id", tenantId).in("invoice_id", ids),
    service.from("bank_verifications").select("invoice_id").eq("tenant_id", tenantId).eq("state", "pending").in("invoice_id", ids),
  ]);
  if (bErr) throw new PersistenceError("bank details", bErr.code, "load");
  if (pErr) throw new PersistenceError("bank verifications", pErr.code, "load");
  const skip = new Set((pending ?? []).map((p) => p.invoice_id as string));
  const targets = (withBank ?? []).map((b) => b.invoice_id as string).filter((id) => !skip.has(id));

  let n = 0;
  for (const id of targets) {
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
