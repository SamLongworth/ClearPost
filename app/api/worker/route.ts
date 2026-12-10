import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runWorker, scheduleDueWork } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { recordHeartbeat } from "@/lib/ops/heartbeat";
import { defaultOpsDeps, runOpsChecks } from "@/modules/ops/alerts";
import { reconcileDepsFromEnv, reconcileUndelivered } from "@/lib/inbound/reconcile";
import { functionEndsAt } from "@/lib/jobs/durations";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  return expected.length === got.length && timingSafeEqual(expected, got);
}

// Invoked by Vercel Cron (which sends "Authorization: Bearer $CRON_SECRET").
// Enqueues periodic syncs, then works through due jobs, claiming only what can finish before the function stops.
export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const service = createServiceClient();
  // Queueing periodic work never stops the jobs themselves from running (review Tier 2, T2.6).
  try {
    await scheduleDueWork(service);
  } catch {
    console.error("[worker] could not queue the periodic work this run");
  }
  // Module entitlements whose agreed end date has passed become "ended" (audited; accounts payable stops as in
  // migration 0047). Never allowed to stop the worker itself.
  try {
    const { error } = await service.rpc("end_expired_entitlements");
    if (error) throw error;
  } catch {
    console.error("[modules] could not end expired entitlements this run");
  }
  // Operator alerts and the daily summary (stage F). Never allowed to stop the worker itself.
  try {
    await runOpsChecks(service, defaultOpsDeps());
  } catch {
    console.error("[ops] the operator checks failed this run");
  }
  // Emails Postmark could not deliver to us (needs the Postmark server token). Never stops the worker.
  const reconcile = reconcileDepsFromEnv();
  if (reconcile) {
    try {
      await reconcileUndelivered(service, reconcile);
    } catch {
      console.error("[inbound] could not check Postmark for undelivered emails this run");
    }
  }
  const { processed } = await runWorker(service, { workerId: `cron-${Date.now()}`, budgetMs: 240_000, endsAt: functionEndsAt(startedAt, maxDuration) });
  // The heartbeat is written only after the worker has run, so the health check goes stale if the route keeps
  // failing before it gets to the jobs (review Tier 2, T2.6).
  await recordHeartbeat(service);
  return NextResponse.json({ processed });
}
