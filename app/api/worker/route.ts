import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runWorker, scheduleDueWork } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { recordHeartbeat } from "@/lib/ops/heartbeat";
import { defaultOpsDeps, runOpsChecks } from "@/modules/ops/alerts";
import { reconcileDepsFromEnv, reconcileUndelivered } from "@/lib/inbound/reconcile";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

function authorised(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  return expected.length === got.length && timingSafeEqual(expected, got);
}

// Invoked by Vercel Cron (which sends "Authorization: Bearer $CRON_SECRET").
// Enqueues periodic syncs, then works through due jobs for up to ~50 seconds.
export async function GET(req: NextRequest) {
  if (!authorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const service = createServiceClient();
  await recordHeartbeat(service);
  await scheduleDueWork(service);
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
  const { processed } = await runWorker(service, { workerId: `cron-${Date.now()}`, budgetMs: 45_000 });
  return NextResponse.json({ processed });
}
