import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PersistenceError } from "@/lib/jobs/errors";

/*
  Finding invoices in the review queue by supplier name or invoice number, across ALL of the tenant's
  invoices: any status (posted and rejected included) and any date, not just the open queue and the period.
  Emailed documents dropped as not invoices (discarded_at) are never results: they were never invoices.
  Read through the signed-in user's session, so row-level security decides what they can see.
*/

export const SEARCH_LIMIT = 500;

/** The search text as typed, tidied: trimmed, inner spaces collapsed, at most 100 characters; null if empty. */
export function normaliseQuery(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const q = raw.replace(/\s+/g, " ").trim().slice(0, 100);
  return q.length ? q : null;
}

/** An ILIKE pattern matching the text anywhere, with % _ and \ taken literally (so "50%" finds "50%"). */
export function containsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * Invoices whose supplier name or invoice number contains the text (case-insensitive), newest first, at most
 * SEARCH_LIMIT. Two simple queries merged by id, rather than one OR filter, so no character in the text can
 * change the filter itself.
 */
export async function searchInvoices<T extends { id: string; received_at: string }>(
  supabase: SupabaseClient,
  tenantId: string,
  q: string,
  columns: string,
): Promise<{ rows: T[]; truncated: boolean }> {
  const pattern = containsPattern(q);
  const [bySupplier, byNumber] = await Promise.all([
    supabase.from("invoices").select(columns).eq("tenant_id", tenantId).is("discarded_at", null).ilike("supplier_name_raw", pattern).order("received_at", { ascending: false }).limit(SEARCH_LIMIT),
    supabase.from("invoices").select(columns).eq("tenant_id", tenantId).is("discarded_at", null).ilike("invoice_number", pattern).order("received_at", { ascending: false }).limit(SEARCH_LIMIT),
  ]);
  if (bySupplier.error) throw new PersistenceError("invoices", bySupplier.error.code, "load");
  if (byNumber.error) throw new PersistenceError("invoices", byNumber.error.code, "load");
  const byId = new Map<string, T>();
  for (const r of [...((bySupplier.data ?? []) as unknown as T[]), ...((byNumber.data ?? []) as unknown as T[])]) byId.set(r.id, r);
  const rows = [...byId.values()].sort((a, b) => (a.received_at < b.received_at ? 1 : a.received_at > b.received_at ? -1 : 0));
  const truncated = (bySupplier.data?.length ?? 0) >= SEARCH_LIMIT || (byNumber.data?.length ?? 0) >= SEARCH_LIMIT || rows.length > SEARCH_LIMIT;
  return { rows: rows.slice(0, SEARCH_LIMIT), truncated };
}
