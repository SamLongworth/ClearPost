import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runWorker, scheduleDueWork } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";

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
  await scheduleDueWork(service);
  const { processed } = await runWorker(service, { workerId: `cron-${Date.now()}`, budgetMs: 50_000 });
  return NextResponse.json({ processed });
}
