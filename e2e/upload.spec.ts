import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { OUT } from "./support/env";
import { signIn } from "./support/auth";
import { E2E_ADMIN, FAILED_XERO_MESSAGE } from "./support/globalSetup";

// An admin enrols two-step verification, uploads a synthetic invoice, and follows it through intake,
// extraction (fixture mode: nothing is sent to a model) and the checks to the detail screen.

test("upload to detail: an invoice is read, checked and shown with its document", async ({ page }) => {
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { pdfPath: string; number: string; supplier: string; gross: string; readyId: string; readyNumber: string };

  // Admins (like everyone) must enrol in two-step verification before they reach the app.
  await signIn(page, E2E_ADMIN);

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

  // Segregation of duties: the admin uploaded this invoice, so the button is disabled and says why.
  await expect(page.getByRole("button", { name: "Approve and post draft bill to Xero" })).toBeDisabled();
  await expect(page.getByText("You uploaded this invoice, so someone else must approve it.")).toBeVisible();
  await expect(page.getByTestId("invoice-arrival")).toHaveText(/^Uploaded by .+, \d{1,2} \w{3} \d{4}/); // the band says how it arrived

  // A ready invoice they did not upload or code: approve it, with a comment.
  await page.goto(`/review-queue/${run.readyId}`);
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Ready to post");
  await page.getByLabel("Comment (optional)").fill("Checked against the purchase order");
  await page.getByRole("button", { name: "Approve and post draft bill to Xero" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Approved." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Approved");
  await expect(page.getByRole("region", { name: "Approval", exact: true })).toContainText("Approved by");
  await expect(page.getByRole("region", { name: "Approval", exact: true })).toContainText("Posting to Xero requested");
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Approved");
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Posting to Xero requested");
  // The approval comment is on the screen's audit trail, in full (as in the export).
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Comment: Checked against the purchase order");
  // Approving queued the posting AND started the worker straight away (no scheduled run, and this test never
  // runs the worker itself). This test server has posting switched off, so the job reports that it is waiting,
  // which shows the worker ran: without it the section would still say "Queued to post to Xero."
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("region", { name: "Posting to Xero" })).toContainText("posting to Xero is switched off on this server");
  }).toPass({ timeout: 60_000 });
  // Approved invoices are frozen: no more decisions and no coding changes.
  await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
  await expect(page.getByLabel("Nominal code")).toBeDisabled();
});

test("a failed posting shows the reason, Xero's own message to an admin, and Retry", async ({ page }) => {
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { failedAdminId: string };
  await signIn(page, E2E_ADMIN); // enrolled by the test above, so this answers the challenge
  await page.goto(`/review-queue/${run.failedAdminId}`);
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Failed");
  await expect(page.getByRole("alert").filter({ hasText: "Posting to Xero failed" })).toContainText("7400 is archived in Xero");
  const posting = page.getByRole("region", { name: "Posting to Xero" });
  await expect(posting).toContainText("Xero said");
  await expect(posting).toContainText(FAILED_XERO_MESSAGE);
  await expect(page.getByRole("button", { name: "Send back to review" })).toBeVisible();
  await page.getByRole("button", { name: "Retry posting" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Posting queued again." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Approved");
  await expect(page.getByRole("region", { name: "Posting to Xero" })).toContainText("Attempt 2.");
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Posting to Xero retried");

  // The admin's errors page.
  await page.goto("/settings/errors");
  await expect(page.getByRole("heading", { name: "Errors" })).toBeVisible();
});
