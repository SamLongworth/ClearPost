import { canWrite } from "@/lib/auth/roles";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { validateBatch, validateDeclared, type DeclaredFile } from "@/lib/intake/declared";
import { checkUploadRate } from "@/lib/intake/rateLimit";
import { createServiceClient } from "@/lib/supabase/service";
import { createUploadTarget, invoicePath } from "@/lib/storage/invoices";
import { requireModuleApi } from "@/lib/tenancy/entitlements";
import { sameOrigin } from "@/lib/xero/routeHelpers";

type StartResult =
  | { ok: true; invoiceId: string; path: string; token: string; contentType: string }
  | { ok: false; message: string };

function isDeclared(v: unknown): v is DeclaredFile {
  const f = v as DeclaredFile;
  return !!f && typeof f.name === "string" && typeof f.type === "string" && typeof f.size === "number";
}

// Step 1 of an upload: the browser says what it wants to send; the server decides whether to accept it,
// chooses the storage path itself, and hands back a one-time upload token for that path only.
// Admins and approvers only (the database also refuses the invoice row for anyone else).
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Request not allowed." }, { status: 403 });
  const guard = await requireModuleApi("ap"); // accounts payable only (403 without it)
  if ("response" in guard) return guard.response;
  const ctx = guard.ctx;
  if (!canWrite(ctx.role)) return NextResponse.json({ error: "Only admins and approvers can upload invoices." }, { status: 403 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const files = (body as { files?: unknown }).files;
  if (!Array.isArray(files) || !files.every(isDeclared)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const batch = validateBatch(files);
  if (!batch.ok) return NextResponse.json({ error: batch.message }, { status: 400 });

  const service = createServiceClient();
  const limited = await checkUploadRate(service, ctx.tenant.id, ctx.user.id, files.length);
  if (limited) return NextResponse.json({ error: limited }, { status: 429 });
  const results: StartResult[] = [];
  for (const file of files) {
    const declared = validateDeclared(file);
    if (!declared.ok) {
      results.push({ ok: false, message: declared.message });
      continue;
    }
    const invoiceId = randomUUID();
    try {
      const target = await createUploadTarget(service, invoicePath(ctx.tenant.id, invoiceId));
      results.push({ ok: true, invoiceId, path: target.path, token: target.token, contentType: declared.mime });
    } catch {
      results.push({ ok: false, message: "Could not prepare the upload. Try again." });
    }
  }
  return NextResponse.json({ results });
}
