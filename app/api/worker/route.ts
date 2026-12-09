import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runWorker, scheduleDueWork } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { recordHeartbeat } from "@/lib/ops/heartbeat";
import { defaultOpsDeps, runOpsChecks } from "@/modules/ops/alerts";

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
  // Operator alerts and the daily summary (stage F). Never allowed to stop the worker itself.
  try {
    await runOpsChecks(service, defaultOpsDeps());
  } catch {
    console.error("[ops] the operator checks failed this run");
  }
  const { processed } = await runWorker(service, { workerId: `cron-${Date.now()}`, budgetMs: 45_000 });
  return NextResponse.json({ processed });
}
