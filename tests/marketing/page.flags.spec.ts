import { expect, test } from "@playwright/test";

// With every flag on: How it works mentions forwarding emails; Security adds the two company facts.

test("how it works and security with the flags on", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".mk-step").first()).toContainText("Forward supplier emails to your Clearpost address");
  await expect(page.locator("#security li h3")).toContainText(["ICO registered.", "Professional indemnity insurance."]);
  await expect(page.locator(".mk-feature-list")).toContainText("Forward supplier emails to Clearpost");
});
