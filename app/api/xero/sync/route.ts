import { canWrite } from "@/lib/auth/roles";
import { after, type NextRequest } from "next/server";
import { enqueueJob, runWorker } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { requireModuleApi } from "@/lib/tenancy/entitlements";
import { redirectTo, sameOrigin } from "@/lib/xero/routeHelpers";
import { functionEndsAt } from "@/lib/jobs/durations";

export const maxDuration = 300;

// "Sync now". Admins and approvers. At most one manual sync per connection per minute.
export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  if (!sameOrigin(req)) return redirectTo(req, "/connections/xero?status=forbidden");
  const guard = await requireModuleApi("ap"); // accounts payable only (403 without it)
  if ("response" in guard) return guard.response;
  const ctx = guard.ctx;
  if (!canWrite(ctx.role)) return redirectTo(req, "/connections/xero?status=forbidden");

  const service = createServiceClient();
  const { data: conn } = await service
    .from("connections")
    .select("id")
    .eq("tenant_id", ctx.tenant.id)
    .eq("provider", "xero")
    .eq("status", "connected")
    .maybeSingle();
  if (!conn) return redirectTo(req, "/connections/xero");

  await enqueueJob(service, {
    tenantId: ctx.tenant.id,
    type: "xero.sync",
    payload: { connectionId: conn.id },
    idempotencyKey: `xero.sync:${conn.id}:manual:${Math.floor(Date.now() / 60_000)}`,
  });
  after(() => runWorker(createServiceClient(), { workerId: "after-sync-now", budgetMs: 240_000, endsAt: functionEndsAt(startedAt, maxDuration) }).then(() => undefined));
  return redirectTo(req, "/connections/xero?status=sync_queued");
}
