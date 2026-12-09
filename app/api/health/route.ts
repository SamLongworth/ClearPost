import { NextResponse } from "next/server";
import { isDeployment } from "@/lib/env/appEnv";
import { checkDeployConfig } from "@/lib/env/deployConfig";
import { marketingLeadsReady } from "@/lib/marketing/leadsReady";
import { marketingPublished } from "@/lib/marketing/site";
import { createServiceClient } from "@/lib/supabase/service";
import { workerIsFresh } from "@/lib/ops/heartbeat";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

/*
  Uptime check (Week 4 stage B). Public, and returns no data: only whether this server's settings are complete
  and whether it can reach its database. 200 {"status":"ok"} or 503 {"status":"unavailable"}, with the failing
  part named ("settings", "database", "worker" when the scheduled worker has not run as often as it should
  (deployments only; lib/ops/heartbeat.ts), or "marketing leads" when the site is published but walkthrough
  requests cannot be stored), never which setting or why: the reason is logged on the server. Nothing is cached.
*/
export async function GET() {
  const failed: string[] = [];
  if (isDeployment() && checkDeployConfig(process.env, "runtime").errors.length) failed.push("settings");
  try {
    // The smallest possible query: one row's id from a table every tenant has, nothing returned to the caller.
    const { error } = await createServiceClient().from("tenants").select("id", { head: true, count: "estimated" }).limit(1);
    if (error) failed.push("database");
  } catch {
    failed.push("database");
  }
  if (isDeployment() && !failed.includes("database") && !(await workerIsFresh(createServiceClient()))) {
    console.error("[health] the scheduled worker has not run recently (ops_heartbeats)");
    failed.push("worker");
  }
  if (marketingPublished() && !failed.includes("database")) {
    const leads = await marketingLeadsReady(createServiceClient());
    if (!leads.ok) {
      console.error(`[marketing] marketing leads unavailable: ${leads.reason}`);
      failed.push("marketing leads");
    }
  }
  const body = failed.length ? { status: "unavailable", failed } : { status: "ok" };
  return NextResponse.json(body, { status: failed.length ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
