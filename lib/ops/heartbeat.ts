import type { SupabaseClient } from "@supabase/supabase-js";

/*
  The scheduled worker's heartbeat (stage F). Each scheduled run records the time; /api/health reports
  "worker" when the last run is older than expected, so an uptime monitor notices if scheduled work stops
  (a cron misconfigured, the plan downgraded, the route failing). Server only.
*/

/** How old the last run may be: every 10 minutes in production (30 allows two misses); once a day otherwise. */
export function workerStaleMinutes(env: Record<string, string | undefined> = process.env): number {
  const set = Number(env.WORKER_STALE_MINUTES);
  if (Number.isInteger(set) && set > 0) return set;
  return env.CLEARPOST_ENV === "production" ? 30 : 26 * 60;
}

export async function recordHeartbeat(service: SupabaseClient, now: Date = new Date()): Promise<void> {
  await service.from("ops_heartbeats").upsert({ name: "worker", at: now.toISOString() }, { onConflict: "name" });
}

/** True when the worker has run recently enough. A missing heartbeat counts as stale. */
export async function workerIsFresh(service: SupabaseClient, now: Date = new Date(), env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const { data, error } = await service.from("ops_heartbeats").select("at").eq("name", "worker").maybeSingle();
  if (error || !data) return false;
  return now.getTime() - new Date(data.at as string).getTime() <= workerStaleMinutes(env) * 60_000;
}
