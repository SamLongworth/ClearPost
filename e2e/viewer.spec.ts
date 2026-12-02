import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_STATE } from "./support/auth";
import { OUT } from "./support/env";
import { FAILED_XERO_MESSAGE } from "./support/globalSetup";

// The seeded local viewer, signed in with two-step verification by the setup project.
const FLAGGED_ID = "10000000-0000-4000-8000-000000000004"; // AFM-0198, bank details differ
const OTHER_TENANT_ID = "10000000-0000-4000-8000-0000000000f1"; // belongs to Other Co

test.describe("review queue and invoice detail (viewer)", () => {
  test.use({ storageState: VIEWER_STATE });

  test("a failed posting shows the reason but not Xero's own message, and no Retry", async ({ page }) => {
    const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { failedViewerId: string };
    await page.goto(`/review-queue/${run.failedViewerId}`);
    await expect(page.getByRole("alert").filter({ hasText: "Posting to Xero failed" })).toContainText("7400 is archived in Xero");
    await expect(page.getByRole("region", { name: "Posting to Xero" })).toContainText("Posting to Xero failed.");
    await expect(page.getByText("Xero said")).toHaveCount(0);
    await expect(page.getByText(FAILED_XERO_MESSAGE)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry posting" })).toHaveCount(0);
    await page.goto("/settings/errors");
    await expect(page.getByRole("heading", { name: "Errors" })).toHaveCount(0); // admins only
  });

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
    await expect(page.getByText("Only admins and approvers can approve invoices.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);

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
