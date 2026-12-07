// The gzipped size of the features animations' client JavaScript (docs/LANDING_PAGE_SPEC.md section 6): the runner,
// the one control and the shared pause switch, compiled and minified as the browser gets them (React, shared with
// the rest of the page, is not counted). Prints the size; fails above the 3 kB budget.
//   node scripts/motion-size.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gzipSync } from "node:zlib";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { minify } = require("next/dist/compiled/terser");
const files = ["lib/marketing/motion.ts", "components/marketing/features/MotionRunner.tsx", "components/marketing/features/MotionControl.tsx"];
const code = files
  .map((f) => {
    const out = ts.transpileModule(readFileSync(f, "utf8"), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    // One module: drop the imports between these files; keep React's (shared, not counted).
    return out.replace(/^import .*@\/lib\/marketing\/motion.*$/gm, "").replace(/^"use client";$/gm, "");
  })
  .join("\n");
const min = await minify(code, { module: true, compress: true, mangle: true });
const bytes = gzipSync(min.code).length;
console.log(`animation JavaScript: ${bytes} bytes gzipped (${min.code.length} minified); budget 3072`);
process.exitCode = bytes < 3072 ? 0 : 1;
