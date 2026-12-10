import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { nextCode, readEnrolmentKey } from "./auth";

/**
 * An admin (already signed in on `admin`) invites a budget holder, then the budget holder accepts on their
 * own browser context: password, two-step enrolment, the portal. Returns their page and context.
 */
export async function inviteAndOnboard(
  admin: Page,
  browser: Browser,
  who: { name: string; email: string; department: string; password: string; phone?: boolean },
): Promise<{ page: Page; context: BrowserContext }> {
  await admin.goto("/settings/budget-holders");
  const invite = admin.getByRole("form", { name: "Invite a budget holder" });
  await invite.getByLabel("Name").fill(who.name);
  await invite.getByLabel("Email address").fill(who.email);
  await invite.getByLabel("Department").fill(who.department);
  await invite.getByRole("button", { name: "Send invitation" }).click();
  await expect(admin.getByRole("status").filter({ hasText: `Invitation sent to ${who.email}.` })).toBeVisible();

  await admin.goto("/dev/outbox");
  const item = admin.getByRole("listitem").filter({ hasText: `To ${who.email}` }).filter({ hasText: "has invited you to approve invoices" }).first();
  const body = await item.locator("pre").innerText();
  const path = body.match(/\/auth\/accept\?token_hash=[0-9a-f]+&type=invite/)?.[0];
  if (!path) throw new Error("No invitation link in the outbox.");

  const context = await browser.newContext(who.phone ? { viewport: { width: 390, height: 844 } } : {});
  const page = await context.newPage();
  await page.goto(path);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await page.waitForURL(/\/welcome$/);
  await page.getByLabel("New password").fill(who.password);
  await page.getByLabel("Confirm password").fill(who.password);
  await page.getByRole("button", { name: "Set password and continue" }).click();
  await page.waitForURL(/\/mfa$/);
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  await readEnrolmentKey(page, who.email);
  await page.getByLabel("Verification code").fill(await nextCode(who.email));
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL(/\/portal$/);
  return { page, context };
}
