import { canWrite } from "@/lib/auth/roles";
import { after, NextResponse, type NextRequest } from "next/server";
import { recordUserEvent } from "@/lib/audit";
import { safeFileName } from "@/lib/intake/declared";
import { enqueueJob, runWorker } from "@/lib/jobs/queue";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { fileExists, invoicePath } from "@/lib/storage/invoices";
import { checkUploadRate } from "@/lib/intake/rateLimit";
import { requireModuleApi } from "@/lib/tenancy/entitlements";
import { sameOrigin } from "@/lib/xero/routeHelpers";
import { functionEndsAt } from "@/lib/jobs/durations";

// Room for the worker started after the response (intake, then up to two AI reads with a 120 s timeout each).
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Step 2 of an upload: the file is in storage. Create the invoice (as the signed-in user, so the database
// enforces role and two-step verification), write the audit event, and queue intake.
export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  if (!sameOrigin(req)) return NextResponse.json({ error: "Request not allowed." }, { status: 403 });
  const guard = await requireModuleApi("ap"); // accounts payable only (403 without it)
  if ("response" in guard) return guard.response;
  const ctx = guard.ctx;
  if (!canWrite(ctx.role)) return NextResponse.json({ error: "Only admins and approvers can upload invoices." }, { status: 403 });

  let body: { invoiceId?: unknown; name?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if (typeof body.invoiceId !== "string" || !UUID.test(body.invoiceId)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const invoiceId = body.invoiceId.toLowerCase();
  const fileName = safeFileName(typeof body.name === "string" ? body.name : "");

  const service = createServiceClient();
  const path = invoicePath(ctx.tenant.id, invoiceId);
  if (!(await fileExists(service, path))) return NextResponse.json({ error: "The file did not arrive. Try again." }, { status: 409 });
  // Checked again here: the start step only counts completed uploads, so a burst of starts cannot get round it.
  const limited = await checkUploadRate(service, ctx.tenant.id, ctx.user.id, 1);
  if (limited) return NextResponse.json({ error: limited }, { status: 429 });

  const supabase = await createClient();
  const { error } = await supabase.from("invoices").insert({ id: invoiceId, tenant_id: ctx.tenant.id, source: "upload", file_path: path, status: "received" });
  if (error) {
    if (error.code === "42501") return NextResponse.json({ error: "You do not have permission to upload invoices." }, { status: 403 });
    if (error.code !== "23505") return NextResponse.json({ error: "Could not save the invoice." }, { status: 500 });
    // Already registered: a retry. Only for this person's own upload in this organisation; it carries on where the
    // first attempt stopped, so an upload never goes ahead without its audit line (review Tier 2, T2.13).
    const { data: mine } = await supabase.from("invoices").select("id, uploaded_by").eq("id", invoiceId).eq("tenant_id", ctx.tenant.id).maybeSingle();
    if (!mine || (mine as { uploaded_by: string | null }).uploaded_by !== ctx.user.id) return NextResponse.json({ error: "Could not save the invoice." }, { status: 409 });
  }

  const { count: logged } = await supabase.from("invoice_events").select("id", { count: "exact", head: true }).eq("invoice_id", invoiceId).eq("event_type", "invoice.uploaded");
  if (!logged) {
    try {
      await recordUserEvent(supabase, { tenantId: ctx.tenant.id, invoiceId, type: "invoice.uploaded", detail: { summary: `Uploaded ${fileName}`, file_name: fileName } });
    } catch {
      return NextResponse.json({ error: "Could not record the upload in the audit log." }, { status: 500 });
    }
  }

  await enqueueJob(service, { tenantId: ctx.tenant.id, type: "invoice.intake", payload: { invoiceId }, idempotencyKey: `invoice.intake:${invoiceId}` });
  after(() => runWorker(createServiceClient(), { workerId: "after-upload", budgetMs: 240_000, endsAt: functionEndsAt(startedAt, maxDuration) }).then(() => undefined));
  return NextResponse.json({ ok: true, invoiceId });
}
