import { expect, test, type Page } from "@playwright/test";

// The seeded local viewer (dev-only password from supabase/seed.sql; these accounts exist only locally).
const VIEWER = { email: "viewer@hartley-webb.example.test", password: "clearpost-dev-only-1" };
const FLAGGED_ID = "10000000-0000-4000-8000-000000000004"; // AFM-0198, bank details differ
const OTHER_TENANT_ID = "10000000-0000-4000-8000-0000000000f1"; // belongs to Other Co

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test.describe("review queue and invoice detail (viewer)", () => {
  test.beforeEach(async ({ page }) => signIn(page, VIEWER));

  test("the queue links each invoice to its detail screen", async ({ page }) => {
    await page.goto("/review-queue");
    await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
    await page.getByRole("link", { name: "Ashgrove Facilities Management" }).click();
    await expect(page).toHaveURL(new RegExp(`/review-queue/${FLAGGED_ID}$`));
  });

  test("a flagged invoice shows the reason, the failed check and a blocked approval", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    const crumb = page.getByRole("navigation", { name: "Invoice" });
    await expect(crumb.getByText("AFM-0198")).toBeVisible();
    await expect(crumb.getByText("Flagged")).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Bank details differ" })).toContainText("differ from the account on file");

    const checks = page.getByRole("region", { name: "Checks" });
    await expect(checks.getByRole("listitem").filter({ hasText: "Bank details match supplier record" })).toContainText("Failed");
    await expect(checks.getByRole("listitem").filter({ hasText: "Duplicate invoice" })).toContainText("Passed");

    const approve = page.getByRole("button", { name: "Approve and post draft bill to Xero" });
    await expect(approve).toBeDisabled();
    await expect(page.getByText("Approval is blocked until this is resolved: bank details match supplier record.")).toBeVisible();

    const fields = page.getByRole("region", { name: "Extracted fields" });
    await expect(fields).toContainText("Ashgrove Facilities Management");
    await expect(fields).toContainText("4,320.00");
    await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("held for review");
  });

  test("a viewer cannot change coding", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    await expect(page.getByLabel("Nominal code")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save coding" })).toHaveCount(0);
  });

  test("previous and next move through the queue", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(/^\d+ of \d+$/)).toBeVisible();
    await page.getByRole("link", { name: "Next invoice" }).click();
    await expect(page).not.toHaveURL(new RegExp(FLAGGED_ID));
    await page.getByRole("link", { name: "Previous invoice" }).click();
    await expect(page).toHaveURL(new RegExp(`${FLAGGED_ID}$`));
  });

  test("another tenant's invoice and its file are not found", async ({ page }) => {
    const res = await page.goto(`/review-queue/${OTHER_TENANT_ID}`);
    expect(res?.status()).toBe(404);
    const file = await page.request.get(`/api/invoices/${OTHER_TENANT_ID}/file`);
    expect(file.status()).toBe(404);
  });

  test("the detail screen follows the design rules: no shadows, gradients or rounded pills", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    const offenders = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll("body *"))) {
        const s = getComputedStyle(el);
        if (s.boxShadow !== "none") bad.push(`shadow on ${el.tagName}`);
        if (s.backgroundImage.includes("gradient")) bad.push(`gradient on ${el.tagName}`);
        if (parseFloat(s.borderTopLeftRadius) > 4 && el.tagName !== "IMG") bad.push(`radius ${s.borderTopLeftRadius} on ${el.tagName}`);
      }
      return bad;
    });
    expect(offenders).toEqual([]);
  });
});
