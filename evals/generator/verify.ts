// Checks the generated files against the manifest: every file exists and is readable, page counts match,
// only the designated copy shares a hash, and regeneration is byte-for-byte identical.
//   npm run eval:verify
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { EVALS_DIR, generateAll } from "./generate.ts";
import type { Case } from "./types.ts";

const cases = JSON.parse(readFileSync(join(EVALS_DIR, "cases.json"), "utf8")) as Case[];
const problems: string[] = [];
const fail = (m: string) => problems.push(m);
const sha = (b: Buffer | Uint8Array) => createHash("sha256").update(b).digest("hex");

const hashes = new Map<string, string[]>();
for (const c of cases) {
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(EVALS_DIR, "fixtures", c.file));
  } catch {
    fail(`${c.id}: file ${c.file} is missing (run npm run eval:generate)`);
    continue;
  }
  const h = sha(bytes);
  hashes.set(h, [...(hashes.get(h) ?? []), c.id]);
  if (c.format === "pdf" || c.format === "pdf-scan") {
    const doc = await PDFDocument.load(bytes).catch(() => null);
    if (!doc) fail(`${c.id}: PDF does not parse`);
    else if (doc.getPageCount() !== c.pages) fail(`${c.id}: expected ${c.pages} pages, file has ${doc.getPageCount()}`);
  } else if (c.format === "pdf-truncated") {
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true }).catch(() => null);
    if (doc && doc.getPageCount() === 1 && bytes.length > 10) {
      // pdf-lib is lenient; a truncated file must at least be missing its end marker.
      if (bytes.subarray(-1024).toString("latin1").includes("%%EOF")) fail(`${c.id}: truncated PDF still has an end marker`);
    }
  } else {
    const meta = await sharp(bytes).metadata();
    if (!meta.width || !meta.height) fail(`${c.id}: image unreadable`);
    if (c.id.startsWith("ignored") && (meta.width ?? 999) > 64) fail(`${c.id}: logo should be tiny`);
  }
}

for (const [h, ids] of hashes) {
  if (ids.length > 1 && !(ids.length === 2 && ids.some((i) => i === "dup-1-exact-copy"))) fail(`unexpected identical files: ${ids.join(", ")} (${h.slice(0, 8)})`);
}
const copy = hashes.get([...hashes.keys()].find((k) => hashes.get(k)!.includes("dup-1-exact-copy")) ?? "");
if (!copy || copy.length !== 2) fail("dup-1-exact-copy must be byte-identical to its original");

// Regeneration must be identical (determinism).
const tmp = mkdtempSync(join(tmpdir(), "clearpost-eval-"));
try {
  const again = await generateAll(tmp);
  for (const c of cases) {
    const current = sha(readFileSync(join(EVALS_DIR, "fixtures", c.file)));
    if (again.hashes[c.file] !== current) fail(`${c.id}: regeneration produced different bytes`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`Eval set verification failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`Eval set OK: ${cases.length} documents, all files readable, page counts match, regeneration is identical.`);
