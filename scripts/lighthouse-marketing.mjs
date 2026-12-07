// Lighthouse, mobile (its default: an emulated mid-range phone on throttled 4G), against a running production build
// of the marketing site. Prints the four category scores and the audits that cost points; writes the HTML report.
//   node scripts/lighthouse-marketing.mjs <url> [report.html]
// Fails (exit 1) below the budget in docs/LANDING_PAGE_SPEC.md: performance 90, the others 95.
// Uses Playwright's Chromium, so no other browser is needed.
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import * as chromeLauncher from "chrome-launcher";
import lighthouse from "lighthouse";

const url = process.argv[2];
const out = process.argv[3];
if (!url) {
  console.error("usage: node scripts/lighthouse-marketing.mjs <url> [report.html]");
  process.exit(2);
}
const BUDGET = { performance: 90, accessibility: 95, "best-practices": 95, seo: 95 };

const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), chromeFlags: ["--headless=new", "--no-sandbox"] });
try {
  const result = await lighthouse(url, { port: chrome.port, logLevel: "error", output: out ? ["json", "html"] : "json" });
  const lhr = result.lhr;
  if (out) writeFileSync(out, Array.isArray(result.report) ? result.report[1] : result.report);
  let failed = false;
  for (const [id, min] of Object.entries(BUDGET)) {
    const score = Math.round((lhr.categories[id]?.score ?? 0) * 100);
    if (score < min) failed = true;
    console.log(`${lhr.categories[id]?.title ?? id}: ${score} (budget ${min})`);
  }
  const m = (id) => lhr.audits[id]?.displayValue ?? "n/a";
  console.log(`LCP ${m("largest-contentful-paint")}, CLS ${m("cumulative-layout-shift")}, TBT ${m("total-blocking-time")}, FCP ${m("first-contentful-paint")}, JS ${m("total-byte-weight")}`);
  const losing = Object.values(lhr.audits).filter((a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable" && a.scoreDisplayMode !== "manual");
  for (const a of losing) console.log(`  - ${a.id}: ${a.title}${a.displayValue ? ` (${a.displayValue})` : ""}`);
  for (const item of lhr.audits["errors-in-console"]?.details?.items ?? []) console.log(`    console: ${item.description ?? ""} ${item.sourceLocation?.url ?? item.url ?? ""}`);
  process.exitCode = failed ? 1 : 0;
} finally {
  await chrome.kill();
}
