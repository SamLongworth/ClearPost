import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAll } from "../../evals/generator/generate";
import type { Case } from "../../evals/generator/types";
import { safeFileName, validateBatch, validateDeclared } from "@/lib/intake/declared";
import { sha256Hex } from "@/lib/intake/hash";
import { MAX_FILE_BYTES, MAX_PDF_PAGES } from "@/lib/intake/limits";
import { detectMime, sniffFile } from "@/lib/intake/sniff";
import { decideIntake } from "@/modules/ap/pipeline/decide";

describe("upload validation (what the browser declares)", () => {
  const ok = (name: string, size: number, type: string) => validateDeclared({ name, size, type });

  it("accepts PDF, PNG and JPEG whose extension and type agree", () => {
    expect(ok("a.pdf", 5000, "application/pdf")).toMatchObject({ ok: true, mime: "application/pdf" });
    expect(ok("scan.PNG", 50_000, "image/png")).toMatchObject({ ok: true });
    expect(ok("photo.jpeg", 50_000, "image/jpeg")).toMatchObject({ ok: true });
  });
  it("refuses other types, mismatched extensions, empty and oversized files", () => {
    expect(ok("a.exe", 5000, "application/octet-stream").ok).toBe(false);
    expect(ok("a.pdf", 5000, "image/png").ok).toBe(false);
    expect(ok("a.docx", 5000, "application/pdf").ok).toBe(false);
    expect(ok("a.pdf", 0, "application/pdf").ok).toBe(false);
    expect(ok("a.pdf", MAX_FILE_BYTES + 1, "application/pdf").ok).toBe(false);
  });
  it("refuses small images but not small PDFs", () => {
    expect(ok("logo.png", 3000, "image/png")).toMatchObject({ ok: false });
    expect(ok("a.pdf", 3000, "application/pdf").ok).toBe(true);
  });
  it("cleans file names for display", () => {
    expect(safeFileName("C:\\Users\\x\\invoice.pdf")).toBe("invoice.pdf");
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("a\u0000b\u001f.pdf")).toBe("ab.pdf");
    expect(safeFileName("x".repeat(500)).length).toBe(120);
    expect(safeFileName("")).toBe("invoice");
  });
  it("limits batch size", () => {
    expect(validateBatch([]).ok).toBe(false);
    expect(validateBatch(Array.from({ length: 11 }, () => ({ name: "a.pdf", size: 1, type: "application/pdf" }))).ok).toBe(false);
    expect(validateBatch([{ name: "a.pdf", size: 1, type: "application/pdf" }]).ok).toBe(true);
  });
});

describe("hashing", () => {
  it("is a stable lower-case SHA-256", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("sniffFile on crafted input", () => {
  it("rejects empty, oversized and unknown content", async () => {
    expect(await sniffFile(new Uint8Array(0))).toMatchObject({ ok: false, reason: "empty" });
    expect(await sniffFile(new Uint8Array(MAX_FILE_BYTES + 1))).toMatchObject({ ok: false, reason: "too_large" });
    expect(await sniffFile(new TextEncoder().encode("hello, this is not an invoice"))).toMatchObject({ ok: false, reason: "unsupported_type" });
  });
  it("trusts the bytes, not the name: an executable renamed .pdf is unsupported", async () => {
    const mz = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    expect(detectMime(mz)).toBeNull();
    expect(await sniffFile(mz)).toMatchObject({ ok: false, reason: "unsupported_type" });
  });
  it("counts pages and enforces the page limit", async () => {
    const make = async (n: number) => {
      const doc = await PDFDocument.create();
      for (let i = 0; i < n; i++) doc.addPage([595, 842]);
      return doc.save();
    };
    expect(await sniffFile(await make(3))).toMatchObject({ ok: true, pages: 3, mime: "application/pdf" });
    expect(await sniffFile(await make(MAX_PDF_PAGES))).toMatchObject({ ok: true, pages: MAX_PDF_PAGES });
    expect(await sniffFile(await make(MAX_PDF_PAGES + 1))).toMatchObject({ ok: false, reason: "too_many_pages" });
  });
  it("reports a PDF with a header but no body as unreadable", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n");
    expect(await sniffFile(bytes)).toMatchObject({ ok: false, reason: "unreadable" });
  });
});

describe("sniffFile on the synthetic eval set", () => {
  let dir = "";
  let cases: Case[] = [];
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "clearpost-intake-"));
    cases = (await generateAll(dir)).cases;
  }, 120_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("accepts every readable document and reports the right page counts", async () => {
    for (const c of cases.filter((x) => x.format !== "pdf-truncated" && x.expected.route !== "ignored_at_intake")) {
      const s = await sniffFile(readFileSync(join(dir, c.file)));
      expect(s.ok, `${c.id}: ${s.ok ? "" : s.message}`).toBe(true);
      if (s.ok) expect(s.pages, c.id).toBe(c.pages);
    }
  });
  it("recognises scans and photos as images or PDFs", async () => {
    const png = await sniffFile(readFileSync(join(dir, "photo-5-northfield.png")));
    const jpg = await sniffFile(readFileSync(join(dir, "photo-6-stonebridge.jpg")));
    expect(png).toMatchObject({ ok: true, mime: "image/png" });
    expect(jpg).toMatchObject({ ok: true, mime: "image/jpeg" });
    if (png.ok) expect(Math.max(png.width!, png.height!)).toBeGreaterThan(1000);
  });
  it("ignores the signature logo as a tiny image", async () => {
    expect(await sniffFile(readFileSync(join(dir, "ignored-1-logo.png")))).toMatchObject({ ok: false, reason: "tiny_image" });
  });
  it("reports the truncated PDF as unreadable", async () => {
    expect(await sniffFile(readFileSync(join(dir, "unreadable-1-truncated.pdf")))).toMatchObject({ ok: false, reason: "unreadable" });
  });
  it("gives the exact copy the same hash as its original", () => {
    const a = sha256Hex(readFileSync(join(dir, "clean-01-brightwell.pdf")));
    const b = sha256Hex(readFileSync(join(dir, "dup-1-exact-copy.pdf")));
    const c = sha256Hex(readFileSync(join(dir, "dup-2-same-number.pdf")));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("intake decision", () => {
  const good = { ok: true as const, mime: "application/pdf" as const, bytes: 1000, pages: 2, width: null, height: null };
  it("treats a held file as a duplicate before anything else", () => {
    expect(decideIntake("inv-1", good)).toEqual({ outcome: "duplicate", duplicateOf: "inv-1" });
    expect(decideIntake("inv-1", { ok: false, reason: "unreadable", message: "x" })).toMatchObject({ outcome: "duplicate" });
  });
  it("sends unreadable and unacceptable files to review with the reason", () => {
    expect(decideIntake(null, { ok: false, reason: "too_many_pages", message: "The PDF has 20 pages. The limit is 15." })).toEqual({
      outcome: "rejected",
      reason: "too_many_pages",
      message: "The PDF has 20 pages. The limit is 15.",
    });
  });
  it("accepts everything else", () => {
    expect(decideIntake(null, good)).toEqual({ outcome: "accepted", pages: 2 });
  });
});
