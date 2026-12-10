import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { signIn } from "./support/auth";
import { OUT } from "./support/env";
import { E2E_ADMIN } from "./support/globalSetup";

// An admin verifies the differing bank details of a flagged invoice: recorded with how and a note, audited,
// the invoice goes back for its checks to run again, and the admin can no longer approve it.
test("an admin verifies bank details on a flagged invoice", async ({ page }) => {
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { bankId: string };
  await signIn(page, E2E_ADMIN);
  await page.goto(`/review-queue/${run.bankId}`);
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Flagged");

  await page.getByRole("button", { name: "Verify bank details" }).click();
  const form = page.getByRole("form", { name: "Verify bank details" });
  await expect(form).toContainText("never ones printed on this invoice");
  await form.getByLabel("How did you confirm them? (required)").selectOption("phone_known_number");
  await form.getByLabel("Note: who you spoke to and when (required)").fill("Spoke to Priya in accounts on the number from our supplier file");
  await form.getByRole("button", { name: "Record verification" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Bank details verified. The checks are running again." })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("navigation", { name: "Invoice" })).toContainText("Needs review");
  const approval = page.getByRole("region", { name: "Approval", exact: true });
  await expect(approval).toContainText("Bank details (Sort code 99-01-23, account ending 5678) verified by phone, on a number already held");
  await expect(approval).toContainText("Spoke to Priya in accounts");
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Bank details verified (phone call to a number already held)");
  // Nobody can approve until the checks have run again, and this admin never can.
  await expect(page.getByRole("button", { name: "Approve and post draft bill to Xero" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Verify bank details" })).toBeDisabled();
});

test("an admin acknowledges a change of bank details in Xero", async ({ page }) => {
  const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { changeId: string };
  await signIn(page, E2E_ADMIN);
  await page.goto(`/review-queue/${run.changeId}`);
  await expect(page.getByRole("region", { name: "Checks" })).toContainText("changed there on 2026-12-01");
  await page.getByRole("button", { name: "Acknowledge bank change in Xero" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Change acknowledged." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("Change of bank details in Xero acknowledged: Sort code 99-04-05, account ending 4321");
});
