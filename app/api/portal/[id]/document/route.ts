import { NextResponse, type NextRequest } from "next/server";
import { sniffFile } from "@/lib/intake/sniff";
import { downloadFile, isInvoicePathShape } from "@/lib/storage/invoices";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * The document of one request, for the budget holder it is assigned to. Access is decided by the database:
 * portal_document_path() runs as the signed-in user and answers only for the assignee of the request, a
 * budget holder with two-step verification; everyone and everything else gets the same 404. Only then is the
 * file fetched with the service role and served from our own origin, so no storage link reaches the browser.
 * Only the file types intake accepts are served, by their real type.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return notFound();

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return notFound();
  const { data: path, error } = await supabase.rpc("portal_document_path", { p_request: id });
  if (error || !isInvoicePathShape(path)) return notFound();

  let bytes: Uint8Array;
  try {
    bytes = await downloadFile(createServiceClient(), path);
  } catch {
    return notFound();
  }
  const sniff = await sniffFile(bytes);
  if (!sniff.ok) return new NextResponse("This file cannot be shown.", { status: 415, headers: { "Cache-Control": "private, no-store" } });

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
