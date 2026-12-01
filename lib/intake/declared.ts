import { ACCEPTED_MIME, MAX_FILE_BYTES, MAX_FILES_PER_BATCH, MIN_IMAGE_BYTES, type AcceptedMime } from "./limits.ts";

/*
  Checks what the browser says about a file BEFORE an upload target is issued. The bytes are
  checked again by sniffFile after upload, so this is a courtesy and a first line of defence,
  never the only one.
*/

export type DeclaredFile = { name: string; size: number; type: string };
export type DeclaredResult = { ok: true; mime: AcceptedMime; name: string } | { ok: false; message: string };

const EXT: Record<string, AcceptedMime> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

/** A display-safe file name: no path, no control characters, at most 120 characters. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (cleaned || "invoice").slice(0, 120);
}

export function validateDeclared(file: DeclaredFile): DeclaredResult {
  const name = safeFileName(file.name);
  if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, message: "The file is empty." };
  if (file.size > MAX_FILE_BYTES) return { ok: false, message: "The file is larger than 10 MB." };
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  const byType = (ACCEPTED_MIME as readonly string[]).includes(file.type) ? (file.type as AcceptedMime) : null;
  const byExt = EXT[ext] ?? null;
  if (!byType || !byExt || byType !== byExt) return { ok: false, message: "Only PDF, PNG and JPEG files are accepted." };
  if (byType !== "application/pdf" && file.size < MIN_IMAGE_BYTES) {
    return { ok: false, message: "The image is too small to be an invoice (under 10 KB)." };
  }
  return { ok: true, mime: byType, name };
}

export function validateBatch(files: DeclaredFile[]): { ok: true } | { ok: false; message: string } {
  if (files.length === 0) return { ok: false, message: "Choose at least one file." };
  if (files.length > MAX_FILES_PER_BATCH) return { ok: false, message: `Upload at most ${MAX_FILES_PER_BATCH} files at a time.` };
  return { ok: true };
}
