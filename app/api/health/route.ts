import { NextResponse } from "next/server";
import { isDeployment } from "@/lib/env/appEnv";
import { checkDeployConfig } from "@/lib/env/deployConfig";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

/*
  Uptime check (Week 4 stage B). Public, and returns no data: only whether this server's settings are complete
  and whether it can reach its database. 200 {"status":"ok"} or 503 {"status":"unavailable"}, with the failing
  part named ("settings" or "database"), never which setting or why. Nothing is cached.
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
  const body = failed.length ? { status: "unavailable", failed } : { status: "ok" };
  return NextResponse.json(body, { status: failed.length ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
