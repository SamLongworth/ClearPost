import { PDFDocument } from "pdf-lib";
import { MAX_FILE_BYTES, MAX_PDF_PAGES, MIN_IMAGE_BYTES, MIN_IMAGE_SIDE_PX, type AcceptedMime } from "./limits.ts";

/*
  Looks at the bytes of a file, not its name or declared type. Nothing here renders or
  executes the file; PDFs are only parsed for their page count.
*/

export type SniffReason = "empty" | "too_large" | "unsupported_type" | "tiny_image" | "unreadable" | "encrypted" | "too_many_pages";

export type Sniff =
  | { ok: true; mime: AcceptedMime; bytes: number; pages: number; width: number | null; height: number | null }
  | { ok: false; reason: SniffReason; message: string };

const fail = (reason: SniffReason, message: string): Sniff => ({ ok: false, reason, message });

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);

export function detectMime(b: Uint8Array): AcceptedMime | null {
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  return null;
}

function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = v.getUint16(i + 2);
    // Start-of-frame markers carry the dimensions (all except DHT, JPG, DAC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

export async function sniffFile(bytes: Uint8Array): Promise<Sniff> {
  if (bytes.length === 0) return fail("empty", "The file is empty.");
  if (bytes.length > MAX_FILE_BYTES) return fail("too_large", "The file is larger than 10 MB.");

  const mime = detectMime(bytes);
  if (!mime) return fail("unsupported_type", "The file is not a PDF, PNG or JPEG.");

  if (mime === "application/pdf") {
    // A complete PDF ends with an end-of-file marker. Truncated downloads and cut-off emails do not.
    const tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - 1024))).toString("latin1");
    if (!tail.includes("%%EOF")) return fail("unreadable", "The PDF is incomplete or damaged.");
    try {
      const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
      const pages = doc.getPageCount();
      if (pages < 1) return fail("unreadable", "The PDF has no pages.");
      if (pages > MAX_PDF_PAGES) return fail("too_many_pages", `The PDF has ${pages} pages. The limit is ${MAX_PDF_PAGES}.`);
      return { ok: true, mime, bytes: bytes.length, pages, width: null, height: null };
    } catch (err) {
      if (err instanceof Error && err.name === "EncryptedPDFError") return fail("encrypted", "The PDF is password protected.");
      return fail("unreadable", "The PDF could not be read.");
    }
  }

  const size = mime === "image/png" ? pngSize(bytes) : jpegSize(bytes);
  if (!size || size.width < 1 || size.height < 1) return fail("unreadable", "The image could not be read.");
  if (bytes.length < MIN_IMAGE_BYTES || Math.max(size.width, size.height) < MIN_IMAGE_SIDE_PX) {
    return fail("tiny_image", "The image is too small to be an invoice (likely a logo or signature).");
  }
  return { ok: true, mime, bytes: bytes.length, pages: 1, width: size.width, height: size.height };
}
