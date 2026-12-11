import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSystemEvent } from "@/lib/audit";
import { PersistenceError } from "@/lib/jobs/errors";
import { selectInChunks } from "@/lib/supabase/inChunks";
import { INVOICE_BUCKET, ownFilePath } from "@/lib/storage/invoices";

/*
  File retention (brief section 7; docs/compliance.md section 3). Deletes the stored invoice file of an
  invoice that is POSTED or REJECTED, retention_days (the tenant's setting) after the posting or the
  rejection. Extracted fields and the audit trail are kept.

  Never deleted:
    - any invoice awaiting approval or posting (any status other than posted or rejected: received,
      extracting, needs_review, ready, flagged, approved, posting, failed);
    - any invoice with a pending department approval request;
    - a rejected invoice whose rejection time cannot be found (nothing to count from);
    - a file whose stored path is not the invoice's own.

  Modes: "dry-run" lists what would be deleted and changes nothing; "delete" deletes, records
  file_deleted_at and writes invoice.file_deleted to the audit trail for each file. The scheduled job uses
  RETENTION_MODE, which is "dry-run" unless set to "delete".
*/

export type RetentionMode = "dry-run" | "delete";
export type RetentionItem = { invoiceId: string; status: "posted" | "rejected"; since: string; dropped?: boolean };

/** How long a dropped ("not an invoice") document's file is kept so it can be restored. */
export const DROPPED_KEEP_DAYS = 30;
export type RetentionResult = { mode: RetentionMode; retentionDays: number; due: RetentionItem[]; deleted: number; kept: { invoiceId: string; reason: string }[] };

export function retentionModeFromEnv(env: Record<string, string | undefined> = process.env): RetentionMode {
  return env.RETENTION_MODE === "delete" ? "delete" : "dry-run";
}

const DAY = 86_400_000;

export async function runRetention(service: SupabaseClient, tenantId: string, options: { mode: RetentionMode; now?: Date }): Promise<RetentionResult> {
  const now = options.now ?? new Date();
  const { data: settings, error: sErr } = await service.from("tenant_settings").select("retention_days").eq("tenant_id", tenantId).maybeSingle();
  if (sErr) throw new PersistenceError("tenant settings", sErr.code, "load");
  const retentionDays = Number(settings?.retention_days ?? 7);
  const cutoff = new Date(now.getTime() - retentionDays * DAY);

  // Candidates: posted or rejected, file still stored. Nothing else is ever looked at.
  const { data: rows, error } = await service
    .from("invoices")
    .select("id, tenant_id, status, posted_at, file_path, discarded_at")
    .eq("tenant_id", tenantId)
    .in("status", ["posted", "rejected"])
    .not("file_path", "is", null)
    .is("file_deleted_at", null)
    .limit(5_000);
  if (error) throw new PersistenceError("invoices", error.code, "load");
  const candidates = (rows ?? []) as { id: string; tenant_id: string; status: "posted" | "rejected"; posted_at: string | null; file_path: string | null; discarded_at: string | null }[];
  const ids = candidates.map((c) => c.id);
  if (!ids.length) return { mode: options.mode, retentionDays, due: [], deleted: 0, kept: [] };

  // In batches (lib/supabase/inChunks.ts). A failed lookup throws: nothing is deleted without it.
  const [pending, rejections] = await Promise.all([
    selectInChunks<{ invoice_id: string }>(ids, "approval requests", (batch) =>
      service.from("approval_requests").select("invoice_id").eq("tenant_id", tenantId).eq("state", "pending").in("invoice_id", batch),
    ),
    selectInChunks<{ invoice_id: string; created_at: string }>(ids, "approvals", (batch) =>
      service.from("invoice_approvals").select("invoice_id, created_at").eq("tenant_id", tenantId).eq("decision", "rejected").eq("kind", "ap").in("invoice_id", batch),
    ),
  ]);
  const hasPending = new Set(pending.map((p) => p.invoice_id));
  const rejectedAt = new Map<string, string>();
  for (const r of rejections) {
    const prev = rejectedAt.get(r.invoice_id);
    if (!prev || r.created_at > prev) rejectedAt.set(r.invoice_id, r.created_at);
  }

  const due: RetentionItem[] = [];
  const kept: { invoiceId: string; reason: string }[] = [];
  for (const c of candidates) {
    if (hasPending.has(c.id)) {
      kept.push({ invoiceId: c.id, reason: "pending department request" });
      continue;
    }
    if (!ownFilePath(c.tenant_id, c.id, c.file_path)) {
      kept.push({ invoiceId: c.id, reason: "stored path is not the invoice's own" });
      continue;
    }
    // A dropped document ("not an invoice") is kept DROPPED_KEEP_DAYS from when it was dropped, whatever the
    // organisation's own setting, so it can be restored (migration 0052).
    if (c.discarded_at) {
      if (new Date(c.discarded_at) > new Date(now.getTime() - DROPPED_KEEP_DAYS * DAY)) continue; // not due yet
      due.push({ invoiceId: c.id, status: c.status, since: c.discarded_at, dropped: true });
      continue;
    }
    const since = c.status === "posted" ? c.posted_at : (rejectedAt.get(c.id) ?? null);
    if (!since) {
      kept.push({ invoiceId: c.id, reason: c.status === "posted" ? "no posting time" : "no rejection time" });
      continue;
    }
    if (new Date(since) > cutoff) continue; // not due yet
    due.push({ invoiceId: c.id, status: c.status, since });
  }
  // Dropped documents are deleted after DROPPED_KEEP_DAYS whatever the mode: they used to be deleted at once, and
  // the 30 days is a promise (they are not invoices). In dry-run, invoice files are only listed, as before.
  const toDelete = options.mode === "delete" ? due : due.filter((d) => d.dropped);

  let deleted = 0;
  for (const item of toDelete) {
    const path = `${tenantId}/${item.invoiceId}`;
    const { error: rmErr } = await service.storage.from(INVOICE_BUCKET).remove([path]);
    if (rmErr) continue; // tried again on the next run
    // Guarded: only if it is still posted or rejected, with the same file and no pending request.
    const { data: done, error: upErr } = await service
      .from("invoices")
      .update({ file_path: null, file_deleted_at: now.toISOString() })
      .eq("id", item.invoiceId)
      .eq("tenant_id", tenantId)
      .in("status", ["posted", "rejected"])
      .eq("file_path", path)
      .select("id");
    if (upErr) throw new PersistenceError("the invoice", upErr.code);
    if (!done?.length) continue;
    await recordSystemEvent(service, {
      tenantId,
      invoiceId: item.invoiceId,
      type: "invoice.file_deleted",
      detail: item.dropped
        ? { summary: `Document deleted: ${DROPPED_KEEP_DAYS} days after it was dropped as not an invoice`, retention_days: DROPPED_KEEP_DAYS, counted_from: item.since, status: item.status }
        : { summary: `Document deleted: ${retentionDays} days after it was ${item.status}`, retention_days: retentionDays, counted_from: item.since, status: item.status },
    });
    deleted++;
  }
  return { mode: options.mode, retentionDays, due, deleted, kept };
}
