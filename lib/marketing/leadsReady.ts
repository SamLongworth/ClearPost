import type { SupabaseClient } from "@supabase/supabase-js";

// Whether walkthrough requests can be stored: the leads table and its insert function are in place and reachable
// (public.marketing_leads_ready, migration 0038, service role only). Used by /api/health and at server start.
// Returns a short reason when not (the database error's code and message; never anything about a visitor).
export async function marketingLeadsReady(service: SupabaseClient): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const { data, error } = await service.rpc("marketing_leads_ready");
    if (error) return { ok: false, reason: `${error.code || "no code"}: ${error.message}`.slice(0, 300) };
    if (data !== true) return { ok: false, reason: "the insert function marketing_submit_lead is missing" };
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
  }
}
