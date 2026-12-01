// Generates the synthetic eval set: files into evals/fixtures (git-ignored, reproducible),
// ground truth into evals/cases.json and the fictional tenant into evals/world.json (both committed).
//   npm run eval:generate
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { PAGE_H, PAGE_W, createPdfCanvas, createSvgCanvas } from "./canvas.ts";
import { buildCases } from "./cases.ts";
import type { CaseDef } from "./cases.ts";
import { drawInvoice, drawOther, drawStatement } from "./layout.ts";
import { scanPage } from "./scan.ts";
import type { Case } from "./types.ts";
import { buildWorld } from "./world.ts";

const here = dirname(fileURLToPath(import.meta.url));
export const EVALS_DIR = resolve(here, "..");

async function pdfFrom(draw: (c: Awaited<ReturnType<typeof createPdfCanvas>>["canvas"]) => number): Promise<{ bytes: Uint8Array; pages: number }> {
  const { canvas, doc } = await createPdfCanvas();
  const pages = draw(canvas);
  return { bytes: await doc.save({ useObjectStreams: false }), pages };
}

async function render(def: CaseDef, produced: Map<string, Uint8Array>, seed: number): Promise<{ bytes: Uint8Array; pages: number }> {
  const r = def.render;
  switch (r.kind) {
    case "copy":
      return { bytes: produced.get(r.of)!, pages: def.case.pages };
    case "truncated": {
      const full = produced.get(r.of)!;
      return { bytes: full.slice(0, Math.floor(full.length * 0.55)), pages: 1 };
    }
    case "tiny": {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#23407a"/><text x="24" y="31" font-family="Helvetica, Arial" font-size="20" font-weight="700" fill="#fff" text-anchor="middle">HW</text></svg>`;
      return { bytes: await sharp(Buffer.from(svg)).png().toBuffer(), pages: 1 };
    }
    case "statement":
      return pdfFrom((c) => drawStatement(c, r.spec));
    case "other":
      return pdfFrom((c) => drawOther(c, r.spec));
    case "invoice": {
      if (!r.scan) return pdfFrom((c) => drawInvoice(c, r.spec));
      const { canvas, svgPages } = await createSvgCanvas();
      const pages = drawInvoice(canvas, r.spec);
      const svgs = svgPages();
      if (r.image) {
        const bytes = await scanPage(svgs[0], r.scan, seed, r.image === "jpg" ? "jpeg" : "png");
        return { bytes, pages: 1 };
      }
      const doc = await PDFDocument.create();
      doc.setCreationDate(new Date(0));
      doc.setModificationDate(new Date(0));
      doc.setProducer("synthetic-eval-generator");
      doc.setCreator("synthetic-eval-generator");
      for (let i = 0; i < svgs.length; i++) {
        const jpg = await scanPage(svgs[i], r.scan, seed + i, "jpeg");
        const image = await doc.embedJpg(jpg);
        doc.addPage([PAGE_W, PAGE_H]).drawImage(image, { x: 0, y: 0, width: PAGE_W, height: PAGE_H });
      }
      return { bytes: await doc.save({ useObjectStreams: false }), pages };
    }
  }
}

export async function generateAll(outDir: string): Promise<{ cases: Case[]; hashes: Record<string, string> }> {
  const index: Record<string, { id: string; doc_type: string; truth: unknown; nominal: string | null }> = {};
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const defs = buildCases();
  const produced = new Map<string, Uint8Array>();
  const hashes: Record<string, string> = {};
  const cases: Case[] = [];
  let seed = 1000;
  for (const def of defs) {
    const { bytes, pages } = await render(def, produced, (seed += 17));
    produced.set(def.case.id, bytes);
    writeFileSync(join(outDir, def.case.file), bytes);
    const hash = createHash("sha256").update(bytes).digest("hex");
    hashes[def.case.file] = hash;
    // The fixture provider looks files up by hash. Files that never reach a model are left out.
    if (def.case.format !== "pdf-truncated" && def.case.expected.route !== "ignored_at_intake") index[hash] ??= { id: def.case.id, doc_type: def.case.doc_type, truth: def.case.truth, nominal: def.case.expected.coding_source === "ai" ? def.case.expected.nominal : null };
    cases.push({ ...def.case, pages });
  }
  writeFileSync(join(outDir, "index.json"), JSON.stringify(index));
  return { cases, hashes };
}

async function main() {
  const out = join(EVALS_DIR, "fixtures");
  const { cases } = await generateAll(out);
  writeFileSync(join(EVALS_DIR, "cases.json"), JSON.stringify(cases, null, 2) + "\n");
  writeFileSync(join(EVALS_DIR, "world.json"), JSON.stringify(buildWorld(), null, 2) + "\n");
  const byCategory: Record<string, number> = {};
  for (const c of cases) byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
  console.log(`Generated ${cases.length} documents in evals/fixtures`);
  console.log(Object.entries(byCategory).map(([k, v]) => `  ${k}: ${v}`).join("\n"));
  const byStatus: Record<string, number> = {};
  for (const c of cases) byStatus[c.expected.status ?? c.expected.route] = (byStatus[c.expected.status ?? c.expected.route] ?? 0) + 1;
  console.log("Expected outcomes:", JSON.stringify(byStatus));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
