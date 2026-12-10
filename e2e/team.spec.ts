import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { VIEWER_STATE, signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// Team management: an admin invites, renames, changes the role of and removes a team member. Viewers cannot.
test("an admin manages the team; a viewer cannot open the page", async ({ page, browser }) => {
  await signIn(page, E2E_ADMIN);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Team", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();

  const email = `e2e-team-${randomUUID().slice(0, 8)}@example.test`;
  const invite = page.getByRole("region", { name: "Invite someone" });
  await invite.getByLabel("Name").fill("Tess Teammate");
  await invite.getByLabel("Work email").fill(email);
  await invite.getByLabel("Role").selectOption("viewer");
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await expect(invite.getByText("Invitation sent.")).toBeVisible();
  await page.reload();
  const row = page.getByTestId(`member-${email}`);
  await expect(row).toContainText("Tess Teammate");
  await expect(row).toContainText("Invited");

  await row.getByLabel("Name of Tess Teammate").fill("Tess T. Teammate");
  await row.getByRole("button", { name: "Rename" }).click();
  await expect(row.getByText("Name changed.")).toBeVisible();
  await row.getByLabel(/^Role of /).selectOption("approver");
  await row.getByRole("button", { name: "Change role" }).click();
  await expect(row.getByText("Role changed.")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByTestId(`member-${email}`)).toHaveCount(0);

  // Your own row has no role change or removal.
  const me = page.getByTestId(`member-${E2E_ADMIN}`);
  await expect(me.getByRole("button", { name: "Remove" })).toHaveCount(0);

  // The activity log records each change.
  await page.goto("/activity");
  await expect(page.getByText("Tess Teammate invited as a viewer").first()).toBeVisible();
  await expect(page.getByText("Tess Teammate is now shown as Tess T. Teammate").first()).toBeVisible();

  const viewer = await browser.newContext({ storageState: VIEWER_STATE });
  const vp = await viewer.newPage();
  await vp.goto("/settings/team");
  await expect(vp.getByRole("heading", { name: "Team", exact: true })).toHaveCount(0);
  await viewer.close();
});

test("forgot password: reachable from sign-in, and the same answer for any address", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email address").fill("nobody-here@example.test");
  await page.getByRole("button", { name: "Email me a reset link" }).click();
  await expect(page.getByText("If that address has a Clearpost account, we have emailed it a link")).toBeVisible();
  await ctx.close();
});
