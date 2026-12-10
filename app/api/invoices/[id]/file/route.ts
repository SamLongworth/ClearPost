import { NextResponse, type NextRequest } from "next/server";
import { sniffFile } from "@/lib/intake/sniff";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { downloadFile, ownFilePath } from "@/lib/storage/invoices";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The invoice document, for the preview on the detail screen. Access is decided by the database: the
// invoice is read through the signed-in user's session, so row-level security says whether they may see it.
// The file itself is fetched with the service role only after that, and served from our own origin, so no
// storage link ever reaches the browser. Only the file types intake accepts are served, by their real type.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Not found", { status: 404 });
  const { data: inv } = await supabase.from("invoices").select("id, tenant_id, file_path").eq("id", id).maybeSingle();
  // Only the invoice's own file, whatever the row says (migration 0033 also stops users changing it).
  if (!inv || !ownFilePath(inv.tenant_id, inv.id, inv.file_path)) return new NextResponse("Not found", { status: 404 });
  // Accounts payable only. The row rule already hides the invoice without the module; this says so explicitly
  // before the file is fetched with the service key (same answer either way, so nothing is revealed).
  const { data: hasAp } = await supabase.rpc("has_module", { p_tenant: inv.tenant_id, p_module: "ap" });
  if (hasAp !== true) return new NextResponse("Not found", { status: 404 });

  let bytes: Uint8Array;
  try {
    bytes = await downloadFile(createServiceClient(), inv.file_path);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
  const sniff = await sniffFile(bytes);
  if (!sniff.ok) return new NextResponse("This file cannot be shown.", { status: 415 });

  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": sniff.mime,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
