import { after } from "next/server";
import { handleInboundEmail } from "@/lib/inbound/handler";
import { supabaseInboundDeps } from "@/lib/inbound/supabaseDeps";
import { runWorker } from "@/lib/jobs/queue";
import { createServiceClient } from "@/lib/supabase/service";
import { functionEndsAt } from "@/lib/jobs/durations";

// Postmark inbound webhook: a thin Next.js adapter around the portable handler (lib/inbound/handler.ts).
// The webhook URL carries Basic Auth credentials (POSTMARK_INBOUND_USER / POSTMARK_INBOUND_PASSWORD).
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  const service = createServiceClient();
  const res = await handleInboundEmail(req, supabaseInboundDeps(service));
  if (res.status === 200) after(() => runWorker(createServiceClient(), { workerId: "after-inbound", budgetMs: 240_000, endsAt: functionEndsAt(startedAt, maxDuration) }).then(() => undefined));
  return res;
}
