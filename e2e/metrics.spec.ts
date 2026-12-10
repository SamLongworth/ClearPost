import { expect, test } from "@playwright/test";
import { VIEWER_STATE, signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// The metrics page: admins only, counts for a month, and usable at 390 pixels wide.
test("an admin sees the month's metrics; a viewer cannot", async ({ page, browser }) => {
  await signIn(page, E2E_ADMIN);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Metrics" }).click();
  await expect(page.getByRole("heading", { name: "Metrics" })).toBeVisible();
  for (const label of ["Invoices received", "Ready without review", "Failures", "AI cost per invoice"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("region", { name: "Failures" })).toContainText("Documents that could not be read");

  // Another month from the picker.
  const months = page.getByRole("navigation", { name: "Month" }).getByRole("link");
  await months.nth(1).click();
  await expect(page).toHaveURL(/\/settings\/metrics\?month=\d{4}-\d{2}$/);
  await expect(months.nth(1)).toHaveAttribute("aria-current", "page");

  // An unknown month falls back to the current one.
  await page.goto("/settings/metrics?month=1999-01");
  await expect(months.nth(0)).toHaveAttribute("aria-current", "page");

  // 390 pixels wide: the metrics themselves fit. (The staff top navigation is wider than a phone on every
  // staff page; that is the shell, not this page.)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  for (const region of [page.getByRole("region", { name: "Failures" }), page.locator("dl").first(), page.getByRole("navigation", { name: "Month" })]) {
    const box = (await region.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }

  const viewer = await browser.newContext({ storageState: VIEWER_STATE });
  const vp = await viewer.newPage();
  await vp.goto("/settings/metrics");
  await expect(vp.getByRole("heading", { name: "Metrics" })).toHaveCount(0);
  await viewer.close();
});
