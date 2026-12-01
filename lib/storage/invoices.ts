import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/*
  Invoice files live in a private bucket as <tenant_id>/<invoice_id>. No client role has a storage
  policy, so only server code (service role) reads or writes them. Browsers upload through a
  one-time signed upload token that this module mints for a path the SERVER chose.
*/

export const INVOICE_BUCKET = "invoices";

export const invoicePath = (tenantId: string, invoiceId: string) => `${tenantId}/${invoiceId}`;

export async function createUploadTarget(service: SupabaseClient, path: string): Promise<{ path: string; token: string }> {
  const { data, error } = await service.storage.from(INVOICE_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error("Could not prepare the upload.");
  return { path, token: data.token };
}

export async function fileExists(service: SupabaseClient, path: string): Promise<boolean> {
  const { data, error } = await service.storage.from(INVOICE_BUCKET).exists(path);
  if (data === true) return true;
  // "Object not found" comes back as an error as well as data: false; anything else is a real failure.
  const e = error as { statusCode?: string; code?: string } | null;
  if (!error || e?.statusCode === "404" || e?.code === "NoSuchKey") return false;
  throw new Error("Could not check the uploaded file.");
}

export async function downloadFile(service: SupabaseClient, path: string): Promise<Uint8Array> {
  const { data, error } = await service.storage.from(INVOICE_BUCKET).download(path);
  if (error || !data) throw new Error("Could not read the stored file.");
  return new Uint8Array(await data.arrayBuffer());
}
