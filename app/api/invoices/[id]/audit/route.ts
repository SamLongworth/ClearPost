import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireModuleApi } from "@/lib/tenancy/entitlements";
import { exportCsv, loadAuditExport, recordExport } from "@/modules/ap/auditExportData";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * GET: the invoice's audit trail as a CSV download. Staff only, with two-step verification (getShellContext
 * sends anyone else to sign in, to /mfa, or to the portal), and read entirely through the user's own session.
 * The export is recorded on the invoice's trail first; if that cannot be written, nothing is downloaded.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireModuleApi("ap"); // accounts payable only (403 without it)
  if ("response" in guard) return guard.response;
  const { id } = await params;
  if (!UUID.test(id)) return notFound();
  const supabase = await createClient();
  const data = await loadAuditExport(supabase, id);
  if (!data) return notFound();
  try {
    await recordExport(supabase, data, "csv");
  } catch {
    return new NextResponse("The export could not be recorded, so it was not made. Try again.", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  return new NextResponse(exportCsv(data), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${data.fileName}"; filename*=UTF-8''${encodeURIComponent(data.fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
