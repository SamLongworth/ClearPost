import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SpendCapError } from "@/lib/ai/errors";
import type { SpendGuard } from "@/lib/ai/spend";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The spending limit for the running app: money recorded in ai_calls over the last 24 hours (all tenants),
 * plus what this job has spent so far, plus a pessimistic estimate of the next call. The limit is a ceiling
 * for the whole service, set by AI_SPEND_CAP_USD. Two jobs running at the same moment could each pass the
 * check, so the real overshoot is bounded by one call per concurrent job; the worker runs jobs one at a time.
 */
export function createLedgerGuard(service: SupabaseClient, capUsd: number, now: () => Date = () => new Date()): SpendGuard {
  let pending = 0;
  return {
    async check(estimateUsd) {
      const since = new Date(now().getTime() - DAY_MS).toISOString();
      const { data, error } = await service.from("ai_calls").select("cost_usd").gte("created_at", since).limit(50_000);
      if (error) throw new Error("Could not check the AI spending limit."); // fail closed: no check, no call
      const spent = (data ?? []).reduce((t, r) => t + Number(r.cost_usd), 0) + pending;
      if (spent + estimateUsd > capUsd) throw new SpendCapError(capUsd, spent);
    },
    record(costUsd) {
      pending += costUsd;
    },
  };
}
