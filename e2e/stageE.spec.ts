import { expect, test } from "@playwright/test";
import { VIEWER_STATE, signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// Stage E screens: getting started on Overview, organisation settings (audited), and the Activity log.
test("an admin sees getting started, changes a setting, and finds the change in the activity log", async ({ page, browser }) => {
  await signIn(page, E2E_ADMIN);
  await page.goto("/");
  const start = page.getByRole("region", { name: "Getting started" });
  await expect(start).toBeVisible();
  await expect(start.getByTestId("onboarding-progress")).toHaveText(/^\d of 5 done$/);
  await expect(start.getByText("Connect Xero", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "See all" })).toHaveAttribute("href", "/activity");

  // Organisation settings: change, check it is saved, then put it back.
  await page.goto("/settings/organisation");
  const days = page.getByLabel(/Keep invoice documents for/);
  const before = await days.inputValue();
  const next = before === "14" ? "15" : "14";
  await days.fill(next);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved. The change is recorded in the activity log.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/Keep invoice documents for/)).toHaveValue(next);
  await days.fill("0");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByLabel(/Keep invoice documents for/)).toHaveValue("0"); // the browser's own check stops it first
  await page.getByLabel(/Keep invoice documents for/).fill(before);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved. The change is recorded in the activity log.")).toBeVisible();

  // The Activity log, filtered to settings, shows both changes, with who made them.
  await page.goto("/activity");
  await expect(page.getByRole("heading", { name: "Activity log" })).toBeVisible();
  await page.getByRole("navigation", { name: "Show" }).getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/activity\?type=settings$/);
  const list = page.getByRole("region", { name: "Activity" });
  await expect(list.getByText(`Settings changed: documents kept ${before} days after posting or rejection (was ${next})`).first()).toBeVisible();
  await expect(list.getByText(`Settings changed: documents kept ${next} days after posting or rejection (was ${before})`).first()).toBeVisible();

  // A viewer reads the activity log, but has no organisation settings and no getting-started list.
  const viewer = await browser.newContext({ storageState: VIEWER_STATE });
  const vp = await viewer.newPage();
  await vp.goto("/settings/organisation");
  await expect(vp.getByRole("heading", { name: "Organisation settings" })).toHaveCount(0);
  await vp.goto("/");
  await expect(vp.getByRole("region", { name: "Getting started" })).toHaveCount(0);
  await vp.goto("/activity");
  await expect(vp.getByRole("heading", { name: "Activity log" })).toBeVisible();
  await viewer.close();
});
