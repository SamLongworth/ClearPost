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
const MOBILE = { width: 440, height: 495 };
const MOBILE_VIEWPORT = { width: 480, height: 900 };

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

/** Hides queue table columns whose heading starts with any of these names. */
async function hideColumns(page: Page, names: string[]): Promise<void> {
  await page.evaluate((hideNames) => {
    const table = document.querySelector("table");
    if (!table) return;
    const heads = [...table.querySelectorAll("thead th")];
    const hide = heads.map((th, i) => (hideNames.some((n) => (th.textContent ?? "").trim().toLowerCase().startsWith(n.toLowerCase())) ? i : -1)).filter((i) => i >= 0);
    for (const row of table.querySelectorAll("tr")) {
      const cells = [...row.children] as HTMLElement[];
      for (const i of hide) if (cells[i]) cells[i].style.display = "none";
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
  await page.goto("/review-queue");
  await expect(page.getByRole("table").first()).toBeVisible();
  if (!DRAFT) {
    const text = await page.locator("body").innerText();
    if (/E2E-|Hidden Supplier|Larkfield Test/.test(text)) {
      throw new Error("The local database has leftover end-to-end test data. Run npm run db:reset (local only), then run this again.");
    }
  }
  await page.addStyleTag({ content: "*{caret-color:transparent!important} nextjs-portal{display:none!important}" });
  await page.evaluate(() => window.scrollTo(0, 0));

  // Desktop: the top of the page, KPI strip and the first rows. The detail columns (Received, Due, Net, VAT,
  // Nominal) are hidden so the columns that matter, Supplier, Invoice, Gross, Checks and Status, stay legible
  // at the size the hero shows the image. It is the real screen with columns cropped, not a mock-up.
  await hideColumns(page, ["Received", "Due", "Net", "VAT", "Nominal"]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await writeImages(await page.screenshot({ clip: { x: 0, y: 0, ...DESKTOP } }), "review-queue-desktop");

  // Mobile: cropped further to Supplier, Gross, Checks and Status rather than shrunk.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await hideColumns(page, ["Invoice"]);
  const box = await page.locator("table").first().boundingBox();
  if (!box) throw new Error("The queue table has no box.");
  await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, box.y - 8));
  const box2 = (await page.locator("table").first().boundingBox())!;
  await writeImages(await page.screenshot({ clip: { x: Math.max(0, box2.x), y: box2.y, width: MOBILE.width, height: MOBILE.height } }), "review-queue-mobile");
  await context.close();
});
