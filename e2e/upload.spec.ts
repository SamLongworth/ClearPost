import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { OUT } from "./support/env";
import { E2E_ADMIN } from "./support/globalSetup";
import { totp } from "./support/totp";

// An admin enrols two-step verification, uploads a synthetic invoice, and follows it through intake,
// extraction (fixture mode: nothing is sent to a model) and the checks to the detail screen.
const PASSWORD = "clearpost-dev-only-1"; // dev-only seed password; local accounts only

test("upload to detail: an invoice is read, checked and shown with its document", async ({ page }) => {
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { pdfPath: string; number: string; supplier: string; gross: string };

  await page.goto("/login");
  await page.getByLabel("Email address").fill(E2E_ADMIN);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  // Admins must enrol before they reach the app.
  await page.waitForURL(/\/mfa/);
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const key = (await page.getByText(/Cannot scan\? Enter this key instead:/).locator("span").innerText()).trim();
  await page.getByLabel("Verification code").fill(totp(key));
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/mfa"));

  await page.goto("/review-queue");
  await page.getByRole("button", { name: "Upload invoice" }).click();
  await page.locator('input[type="file"]').setInputFiles(run.pdfPath);
  await expect(page.getByText("Received, being read")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Done" }).click();

  // The worker runs after the upload response: intake, extraction, then the checks.
  // This run's invoice number is unique; earlier runs' uploads have the same supplier name.
  const row = page.getByRole("row").filter({ hasText: run.number });
  await expect(async () => {
    await page.reload();
    await expect(row).toContainText(run.supplier, { timeout: 2_000 });
    await expect(row).toContainText("Needs review", { timeout: 2_000 });
  }).toPass({ timeout: 90_000 });

  await row.getByRole("link", { name: run.supplier }).click();
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText(run.number);
  const checks = page.getByRole("region", { name: "Checks" });
  // A supplier that is not in Xero, and no bank details printed: new supplier warns, bank does not apply.
  await expect(checks.getByRole("listitem").filter({ hasText: "Supplier matched in Xero" })).toContainText("Check");
  await expect(checks.getByRole("listitem").filter({ hasText: "Bank details match supplier record" })).toContainText("Not applicable");
  await expect(checks.getByRole("listitem").filter({ hasText: "Net plus VAT equals gross" })).toContainText("Passed");
  await expect(page.getByRole("region", { name: "Extracted fields" })).toContainText(run.gross);
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Uploaded");
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Needs review: New supplier.");

  // The document preview is served through the access-checked route, as a PDF.
  const src = await page.getByTitle(`Invoice document ${run.number}`).getAttribute("src");
  const file = await page.request.get(src!);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toBe("application/pdf");
  expect(file.headers()["cache-control"]).toContain("no-store");
});
