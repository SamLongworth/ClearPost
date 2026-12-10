import { expect, test } from "@playwright/test";
import { VIEWER_STATE, signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// Settings > Notifications: each person switches their own optional emails; a viewer receives none.
test("an admin turns the daily digest off and on again; a viewer has nothing to switch", async ({ page, browser }) => {
  await signIn(page, E2E_ADMIN);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Notifications" }).click();
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  const list = page.getByRole("list", { name: "Email notifications" });
  for (const title of ["Assigned to you", "Daily digest", "Posting to Xero failed", "Reconnect Xero", "Bank details changed in Xero"]) {
    await expect(list.getByText(title, { exact: true })).toBeVisible();
  }

  // Make sure it starts On (an earlier run may have left it off), then turn it off and on.
  if ((await page.getByTestId("state-approval_digest").textContent()) === "Off") {
    await page.getByRole("button", { name: "Turn on: Daily digest" }).click();
  }
  await expect(page.getByTestId("state-approval_digest")).toHaveText("On");
  await page.getByRole("button", { name: "Turn off: Daily digest" }).click();
  await expect(page.getByTestId("state-approval_digest")).toHaveText("Off");
  await page.reload();
  await expect(page.getByTestId("state-approval_digest")).toHaveText("Off");
  await page.getByRole("button", { name: "Turn on: Daily digest" }).click();
  await expect(page.getByTestId("state-approval_digest")).toHaveText("On");

  const viewer = await browser.newContext({ storageState: VIEWER_STATE });
  const vp = await viewer.newPage();
  await vp.goto("/settings/notifications");
  await expect(vp.getByText("Your role does not receive any of these emails.")).toBeVisible();
  await viewer.close();
});
