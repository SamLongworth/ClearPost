// Generates the landing page's product screenshots from the real app, so they stay reproducible when the
// product changes. Run: npm run marketing:screenshots   (needs the local Supabase stack running and seeded).
//
// It signs in as the seeded approver (local account, dev-only password from supabase/seed.sql), opens the review
// queue of the sample tenant, and writes AVIF and WebP files at 2x device scale to public/marketing/.
// The approver's authenticator is cleared first, as the end-to-end setup does for its users, so the run can
// enrol a fresh one. Local database only: localSupabase() refuses anything else.
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { signIn } from "../e2e/support/auth";
import { OUT, localSupabase } from "../e2e/support/env";

const APPROVER = "approver@hartley-webb.example.test";
// MARKETING_SHOTS_DRAFT=1 writes to test-results/marketing-draft instead and skips the clean-data check, to try
// out a crop on a messy local database. Never publish draft images.
const DRAFT = process.env.MARKETING_SHOTS_DRAFT === "1";
const OUT_DIR = DRAFT ? resolve("test-results", "marketing-draft") : resolve("public", "marketing");

/** Size of each capture in CSS pixels. The image is saved at twice this (device scale factor 2). */
const DESKTOP = { width: 1040, height: 743 }; // 7:5, the hero frame's ratio
const MOBILE = { width: 514, height: 571 };
const MOBILE_VIEWPORT = { width: 580, height: 900 };
const DESKTOP_VIEWPORT = { width: 1360, height: 1000 };
const BANK_HOLD_INVOICE = "10000000-0000-4000-8000-000000000004"; // AFM-0198 in supabase/seed.sql

async function resetApproverFactors(): Promise<void> {
  const { url, serviceKey } = localSupabase();
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await service.auth.admin.listUsers({ perPage: 200 });
  if (error) throw new Error("Could not list local users.");
  const user = data.users.find((u) => u.email === APPROVER);
  if (!user) throw new Error(`Seed user ${APPROVER} is missing: run supabase db reset.`);
  const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: user.id });
  for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
}

async function writeImages(png: Buffer, name: string): Promise<void> {
  await sharp(png).avif({ quality: 60, effort: 6 }).toFile(join(OUT_DIR, `${name}.avif`));
  await sharp(png).webp({ quality: 80 }).toFile(join(OUT_DIR, `${name}.webp`));
}

/** Takes queue table columns whose heading starts with any of these names out of the page (for the capture only). */
async function hideColumns(page: Page, names: string[]): Promise<void> {
  await page.evaluate((hideNames) => {
    const table = document.querySelector("table");
    if (!table) return;
    const heads = [...table.querySelectorAll("thead th")];
    const hide = heads.map((th, i) => (hideNames.some((n) => (th.textContent ?? "").trim().toLowerCase().startsWith(n.toLowerCase())) ? i : -1)).filter((i) => i >= 0);
    table.style.minWidth = "0"; // the table is laid out for 1240 px; with columns hidden it should fit its container
    table.style.width = "100%";
    for (const row of table.querySelectorAll("tr")) {
      const cells = [...row.children] as HTMLElement[];
      for (const i of [...hide].reverse()) cells[i]?.remove(); // removed, not display:none, so the table lays out only the visible columns
    }
  }, names);
}

test("capture the review queue for the landing page", async ({ browser }) => {
  mkdirSync(OUT_DIR, { recursive: true });
  mkdirSync(OUT, { recursive: true }); // where the sign-in helper keeps this run's authenticator key (Playwright empties test-results at the start of a run)
  await resetApproverFactors();

  const context = await browser.newContext({ deviceScaleFactor: 2, viewport: DESKTOP, reducedMotion: "reduce" });
  const page = await context.newPage();
  await signIn(page, APPROVER);
  // The previous month: the seed dates its invoices relative to today, so most of them were received then.
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  await page.goto(`/review-queue?period=${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`);
  await expect(page.getByRole("table").first()).toBeVisible();
  if (!DRAFT) {
    const text = await page.locator("body").innerText();
    if (/E2E-|Hidden Supplier|Larkfield Test/.test(text)) {
      throw new Error("The local database has leftover end-to-end test data. Run npm run db:reset (local only), then run this again.");
    }
  }
  await page.addStyleTag({ content: "*{caret-color:transparent!important} nextjs-portal{display:none!important}" });
  await page.evaluate(() => window.scrollTo(0, 0));

  // Desktop: the page from its heading down (KPI strip, tabs and the first rows). The product's top bars are
  // left out of the frame: the context bar there reports the local database's Xero state, which is not the
  // story of a sample queue. The detail columns (Received, Due, Net, VAT, Nominal, Conf., Approver) are hidden
  // so Supplier, Invoice, Gross, Checks and Status stay legible at the size the hero shows the image. It is
  // the real screen with columns cropped. No text or number is edited.
  await hideColumns(page, ["Received", "Due", "Net", "VAT", "Nominal", "Conf.", "Approver"]);
  // The top bar and the context bar are taken out of the layout (chrome, not data), so no sliver of them shows,
  // and, with the other columns removed, the table fills the full width of its panel.
  await page.evaluate(() => {
    const main = document.querySelector("main");
    for (let el = main?.previousElementSibling; el; el = el.previousElementSibling) (el as HTMLElement).style.display = "none";
  });
  // Paint only: the rows and the header span the panel (their boxes do) but their cells stop short at the right, so
  // the header band and the row lines are drawn on the row boxes instead of on the cells. No layout, text or number
  // changes.
  const paint = await page.addStyleTag({
    content:
      "table thead tr { box-shadow: inset 0 -1px 0 var(--color-line), inset 0 0 0 100px var(--color-surface-subtle) !important; } " +
      "table thead th { border-bottom: 0 !important; } " +
      "table tbody tr { box-shadow: inset 0 -1px 0 var(--color-divider) !important; } " +
      "table tbody td { border-bottom: 0 !important; }",
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await writeImages(await page.screenshot({ clip: { x: 0, y: 0, ...DESKTOP } }), "review-queue-desktop");
  await paint.evaluate((el) => (el as HTMLElement).remove()); // the mobile crop is captured as the product draws it

  // Mobile: cropped further to Supplier, Gross, Checks and Status rather than shrunk.
  await page.setViewportSize(MOBILE_VIEWPORT);
  // The select column is a checkbox, not data. Long cell text wraps instead of widening the table; the text itself is
  // untouched.
  await hideColumns(page, ["Invoice", "Select"]);
  await page.addStyleTag({ content: "table { table-layout: auto !important; width: 100% !important; } table col, table th, table td { width: auto !important; min-width: 0 !important; } table td, table th { white-space: normal !important; padding-left: 8px !important; padding-right: 8px !important; }" });
  const box = await page.locator("table").first().boundingBox();
  if (!box) throw new Error("The queue table has no box.");
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, box.y - 44));
  const box2 = (await page.locator("table").first().boundingBox())!;
  await writeImages(await page.screenshot({ clip: { x: Math.max(0, box2.x), y: Math.max(0, box2.y - 36), width: MOBILE.width, height: MOBILE.height } }), "review-queue-mobile");

  // Invoice detail of the flagged invoice whose bank details differ (the seeded AFM-0198). Only the right-hand column
  // is captured, and its Extracted fields, Coding and Department approval cards are taken out of the capture so the
  // frame shows what matters for the story: the bank-details alert, the five checks (Bank details: Failed) and
  // Approve disabled. No text or number is edited. The sample invoice beside it (npm run marketing:invoice) is the
  // same invoice.
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await page.goto(`/review-queue/${BANK_HOLD_INVOICE}`);
  await expect(page.getByText("Bank details differ").first()).toBeVisible();
  if (!DRAFT) {
    const text = await page.locator("body").innerText();
    if (/E2E-|Hidden Supplier|Larkfield Test/.test(text)) throw new Error("The local database has leftover end-to-end test data. Run npm run db:reset (local only), then run this again.");
    if (!text.includes("AFM-0198")) throw new Error("The seeded flagged invoice AFM-0198 is not on the detail page.");
  }
  await page.addStyleTag({ content: "*{caret-color:transparent!important} nextjs-portal{display:none!important}" });
  const columnHandle = await page.evaluateHandle(() => {
    const heading = (t: string) => [...document.querySelectorAll("main *")].find((e) => e.children.length === 0 && (e.textContent ?? "").trim() === t);
    const checks = heading("Checks");
    const fields = heading("Extracted fields");
    if (!checks || !fields) throw new Error("Detail page headings not found.");
    let column: Element | null = checks;
    while (column && !column.contains(fields)) column = column.parentElement;
    if (!column) throw new Error("Detail column not found.");
    for (const name of ["Extracted fields", "Coding", "Department approval"]) {
      const h = heading(name);
      let card: Element | null = h ?? null;
      while (card && card.parentElement !== column) card = card.parentElement;
      (card as HTMLElement | null)?.remove();
    }
    return column;
  });
  const column = columnHandle.asElement();
  if (!column) throw new Error("Detail column handle is empty.");
  const cbox = await column.boundingBox();
  if (!cbox) throw new Error("The detail column has no box.");
  const pad = 16;
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, cbox.y - 80));
  const cbox2 = (await column.boundingBox())!;
  await writeImages(await page.screenshot({ clip: { x: cbox2.x - pad, y: cbox2.y - pad, width: cbox2.width + 2 * pad, height: cbox2.height + 2 * pad } }), "invoice-detail");
  await context.close();
});
