import { expect, test, type Locator, type Page } from "@playwright/test";
import { VIEWER_STATE } from "./support/auth";

// The real Clearpost wordmark (public/brand) on every kind of page: white on the black top bar, ink blue on light
// pages. BRAND_SHOTS=<folder> also saves a screenshot of each, for a visual check.
const FLAGGED_ID = "10000000-0000-4000-8000-000000000004"; // AFM-0198
const SHOTS = process.env.BRAND_SHOTS;

async function wordmark(scope: Locator, variant: "white" | "ink-blue") {
  const logo = scope.getByRole("img", { name: "Clearpost" }).first();
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", `/brand/clearpost-wordmark-${variant}.svg`);
  // Loaded, not a broken image.
  expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
}

async function shot(page: Page, name: string, clip = { x: 0, y: 0, width: 1360, height: 300 }) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, clip });
}

test("signed out: the sign-in page shows the ink blue wordmark", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login");
  await wordmark(page.locator("body"), "ink-blue");
  await shot(page, "login");
  await context.close();
});

test.describe("signed in", () => {
  test.use({ storageState: VIEWER_STATE });

  test("the app's black top bar shows the white wordmark, and the tab shows the Clearpost icon", async ({ page }) => {
    await page.goto("/review-queue");
    await wordmark(page.locator("header").first(), "white");
    await expect(page.locator('link[rel="icon"][href="/brand/clearpost-favicon.svg"]')).toHaveCount(1);
    await shot(page, "top-bar", { x: 0, y: 0, width: 1360, height: 120 });
  });

  test("the printed audit trail shows the ink blue wordmark", async ({ page }) => {
    await page.goto(`/print/invoices/${FLAGGED_ID}/audit`);
    await wordmark(page.locator("main"), "ink-blue");
    await expect(page.getByText("Audit trail", { exact: true })).toBeVisible();
    await shot(page, "print");
  });
});
