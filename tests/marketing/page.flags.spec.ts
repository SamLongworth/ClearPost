import { expect, test } from "@playwright/test";

// With the company-fact flags on (ICO and insurance): the security line and the footer carry them. Nothing else on
// the page changes, and the optional blocks (proof quote, guarantee) still show nothing: nothing has been written for them.

test("the security line and the footer with the flags on", async ({ page }) => {
  await page.goto("/");
  const line = page.locator(".mk-security-line");
  await expect(line).toContainText("Two-step verification for every user");
  await expect(line).toContainText("Registered with the Information Commissioner's Office.");
  await expect(line).toContainText("Professional indemnity insurance held.");
  await expect(page.locator("footer")).toContainText("ICO registration:");
  await expect(page.locator(".mk-proof, .mk-guarantee")).toHaveCount(0);
});
