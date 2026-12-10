// Makes the branded trust documents for clients' DPOs and IT teams:
//
//   node scripts/make-trust-pdfs.mjs
//
// Reads docs/trust/*.html (the editable source, styled by docs/trust/trust.css) and writes
// docs/trust/pdf/Clearpost-<name>.pdf. The cover is printed full-bleed; the body pages get a footer with the
// document name, version and page numbers; the two are joined with pdf-lib. Needs Playwright's Chromium
// (already installed for the browser tests) and an internet connection for the Inter font.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

const DOCS = [
  { file: "data-protection.html", out: "Clearpost-Data-protection-overview.pdf", title: "Data protection overview" },
  { file: "security.html", out: "Clearpost-Security-overview.pdf", title: "Security overview" },
];
const VERSION = "Version 0.1 (draft), December 2026";
const dir = resolve("docs", "trust");
mkdirSync(join(dir, "pdf"), { recursive: true });

const footer = (title) => `
  <div style="width:100%; padding:0 18mm; font-family: Inter, Arial, sans-serif; font-size:7.5pt; color:#5b6572; display:flex; justify-content:space-between;">
    <span><strong style="color:#14181f">Clearpost</strong> · ${title} · ${VERSION}</span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
  </div>`;

const browser = await chromium.launch();
try {
  for (const d of DOCS) {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(dir, d.file)).href, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: "print" });

    await page.addStyleTag({ content: "main { display: none !important; } .cover { break-after: auto !important; }" });
    const cover = await page.pdf({ format: "A4", printBackground: true, margin: { top: "0", bottom: "0", left: "0", right: "0" }, pageRanges: "1" });

    await page.reload({ waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.addStyleTag({ content: ".cover { display: none !important; } @page :first { margin: 22mm 18mm 20mm 18mm; }" });
    const body = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: footer(d.title),
      margin: { top: "18mm", bottom: "18mm", left: "18mm", right: "18mm" },
    });
    await page.close();

    const out = await PDFDocument.create();
    out.setTitle(`Clearpost: ${d.title}`);
    out.setAuthor("Clearpost");
    out.setSubject(VERSION);
    for (const part of [cover, body]) {
      const src = await PDFDocument.load(part);
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
    }
    writeFileSync(join(dir, "pdf", d.out), await out.save());
    console.log(`Written docs/trust/pdf/${d.out} (${out.getPageCount()} pages)`);
  }
} finally {
  await browser.close();
}
