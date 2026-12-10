// Upload rate limit: how many invoices one user, and one tenant, may upload per rolling hour. Each upload
// can lead to paid AI calls, so this bounds how fast anyone can spend (the spending caps are the hard stop).
// Counted from the audit log's invoice.uploaded events, which every completed upload writes.

import type { SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_PER_USER_PER_HOUR = 100;
export const DEFAULT_PER_TENANT_PER_HOUR = 300;

export type UploadLimits = { perUser: number; perTenant: number };

function positiveInt(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function uploadLimitsFromEnv(env: Record<string, string | undefined> = process.env): UploadLimits {
  return {
    perUser: positiveInt(env.UPLOAD_LIMIT_PER_USER_PER_HOUR, DEFAULT_PER_USER_PER_HOUR),
    perTenant: positiveInt(env.UPLOAD_LIMIT_PER_TENANT_PER_HOUR, DEFAULT_PER_TENANT_PER_HOUR),
  };
}

export type RateDecision = { ok: true } | { ok: false; message: string };

/** Pure decision: may `adding` more uploads go ahead, given the uploads already made in the last hour? */
export function decideUploadRate(used: { user: number; tenant: number }, adding: number, limits: UploadLimits): RateDecision {
  if (used.user + adding > limits.perUser) {
    return { ok: false, message: `Upload limit reached: at most ${limits.perUser} invoices per person per hour. Try again later.` };
  }
  if (used.tenant + adding > limits.perTenant) {
    return { ok: false, message: `Upload limit reached: at most ${limits.perTenant} invoices per organisation per hour. Try again later.` };
  }
  return { ok: true };
}

/** Uploads completed in the last hour by this user and by this tenant. Fails closed on a database error. */
export async function recentUploads(service: SupabaseClient, tenantId: string, userId: string, now: Date = new Date()): Promise<{ user: number; tenant: number }> {
  const since = new Date(now.getTime() - 3_600_000).toISOString();
  const base = () =>
    service.from("invoice_events").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("event_type", "invoice.uploaded").gte("created_at", since);
  const [byUser, byTenant] = await Promise.all([base().eq("actor_id", userId), base()]);
  if (byUser.error || byTenant.error) throw new Error("Could not check the upload limit.");
  return { user: byUser.count ?? 0, tenant: byTenant.count ?? 0 };
}

/** Checks the limit for `adding` more uploads. Returns a refusal message, or null when allowed. */
export async function checkUploadRate(service: SupabaseClient, tenantId: string, userId: string, adding: number, limits: UploadLimits = uploadLimitsFromEnv()): Promise<string | null> {
  let used: { user: number; tenant: number };
  try {
    used = await recentUploads(service, tenantId, userId);
  } catch {
    return "Could not check the upload limit. Try again.";
  }
  const d = decideUploadRate(used, adding, limits);
  return d.ok ? null : d.message;
}
