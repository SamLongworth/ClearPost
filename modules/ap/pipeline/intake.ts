import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { sha256Hex } from "@/lib/intake/hash";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { sniffFile } from "@/lib/intake/sniff";
import { downloadFile, ownFilePath } from "@/lib/storage/invoices";
import { DUPLICATE_CHECKS, decideIntake } from "./decide";

type InvoiceRow = { id: string; tenant_id: string; status: string; source: string | null; file_path: string | null; file_sha256: string | null; received_at: string };

/**
 * Stage 1 of the pipeline: look at the stored file, hash it, short-circuit duplicates and
 * unreadable files, and record the page count. No model is called here. A file that passes is
 * marked `extracting`, and an `invoice.extract` job is queued to read it.
 * Safe to run twice: a row that has left "received" has been through intake. The hash alone does not count: a
 * failure after recording it used to leave the invoice "received" for good (review Tier 2, T2.7).
 */
/** A status write that fails throws, so the job is retried instead of reporting success with nothing changed. */
async function must(q: PromiseLike<{ error: { code?: string } | null }>): Promise<void> {
  const { error } = await q;
  if (error) throw new Error("Could not record the intake outcome.");
}

export async function runIntake(service: SupabaseClient, invoiceId: string, jobTenantId: string): Promise<void> {
  const { data, error } = await service
    .from("invoices")
    .select("id, tenant_id, status, source, file_path, file_sha256, received_at")
    .eq("id", invoiceId)
    .maybeSingle();
  if (error) throw new Error("Could not load the invoice.");
  const inv = data as InvoiceRow | null;
  if (!inv || inv.tenant_id !== jobTenantId) throw new Error("Invoice not found for this job.");
  if (inv.status !== "received") return;

  const event = (type: string, summary: string, extra: Record<string, string | number | boolean | null> = {}) =>
    recordSystemEvent(service, { tenantId: inv.tenant_id, invoiceId: inv.id, type, detail: { summary, ...extra } });

  if (!ownFilePath(inv.tenant_id, inv.id, inv.file_path)) {
    await service.from("invoices").update({ status: "needs_review", error: "No file was stored for this invoice." }).eq("id", inv.id).eq("tenant_id", inv.tenant_id);
    await event("invoice.unreadable", "No file was stored for this invoice");
    return;
  }

  const bytes = await downloadFile(service, inv.file_path);
  const sha = sha256Hex(bytes);

  // Record the hash first, so two identical files arriving together resolve the same way: the later one is the duplicate.
  const { error: hashError } = await service.from("invoices").update({ file_sha256: sha }).eq("id", inv.id).eq("tenant_id", inv.tenant_id);
  if (hashError) throw new Error("Could not record the file hash.");

  const { data: twins, error: twinError } = await service
    .from("invoices")
    .select("id, received_at")
    .eq("tenant_id", inv.tenant_id)
    .eq("file_sha256", sha)
    .neq("id", inv.id)
    // A rejected or dropped document never blocks the same file being sent again (review Tier 2, T2.8).
    .neq("status", "rejected")
    .is("discarded_at", null)
    .order("received_at", { ascending: true })
    .order("id", { ascending: true });
  if (twinError) throw new Error("Could not look for duplicate files.");
  const earlier = (twins ?? []).find((t) => t.received_at < inv.received_at || (t.received_at === inv.received_at && t.id < inv.id));

  const decision = decideIntake(earlier?.id ?? null, await sniffFile(bytes));

  switch (decision.outcome) {
    case "duplicate":
      await must(service.from("invoices").update({ status: "flagged", checks: DUPLICATE_CHECKS }).eq("id", inv.id).eq("tenant_id", inv.tenant_id));
      await event("invoice.duplicate_detected", "Same file as an earlier invoice. It was not read again.", { duplicate_of: decision.duplicateOf });
      return;
    case "rejected":
      await must(service.from("invoices").update({ status: "needs_review", error: decision.message }).eq("id", inv.id).eq("tenant_id", inv.tenant_id));
      await event("invoice.unreadable", `File not accepted: ${decision.message}`, { reason: decision.reason });
      return;
    case "accepted":
      await must(service.from("invoices").update({ page_count: decision.pages, status: "extracting" }).eq("id", inv.id).eq("tenant_id", inv.tenant_id));
      await event("invoice.received", `Invoice received${inv.source === "email" ? " by email" : ""}. ${decision.pages === 1 ? "1 page" : `${decision.pages} pages`}.`, { pages: decision.pages, source: inv.source });
      await enqueueJob(service, { tenantId: inv.tenant_id, type: "invoice.extract", payload: { invoiceId: inv.id }, idempotencyKey: `invoice.extract:${inv.id}` });
      return;
  }
}
