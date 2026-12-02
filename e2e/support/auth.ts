import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { OUT } from "./env";
import { totp } from "./totp";

// Signs a seeded local user in (dev-only password from supabase/seed.sql; local accounts only) and completes
// two-step verification: enrolling on first use in this run (the key is read from the enrolment screen and
// kept in test-results for this run only), or entering a code from that key afterwards.
export const DEV_PASSWORD = "clearpost-dev-only-1";
const keyFile = (email: string) => join(OUT, `mfa-${email.replace(/[^a-z0-9]/gi, "_")}.key`);
const lastCode = new Map<string, string>();

async function freshCode(email: string, key: string): Promise<string> {
  // A code can only be used once: wait for the next 30-second window if this one was already used.
  let code = totp(key);
  while (code === lastCode.get(email)) {
    await new Promise((r) => setTimeout(r, 1_000));
    code = totp(key);
  }
  lastCode.set(email, code);
  return code;
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  // The app redirects to /mfa after sign-in, sometimes via "/" first: wait for the page that settles.
  const enrol = page.getByRole("button", { name: "Set up authenticator app" });
  const code = page.getByLabel("Verification code");
  const app = page.getByRole("navigation", { name: "Primary" });
  await expect(enrol.or(code).or(app).first()).toBeVisible({ timeout: 30_000 });
  if (await app.isVisible()) return; // already verified in this session

  if (await enrol.isVisible()) {
    await enrol.click();
    const key = (await page.getByText(/Cannot scan\? Enter this key instead:/).locator("span").innerText()).trim();
    writeFileSync(keyFile(email), key);
    await page.getByLabel("Verification code").fill(await freshCode(email, key));
  } else {
    if (!existsSync(keyFile(email))) throw new Error(`No authenticator key for ${email} in this run.`);
    await page.getByLabel("Verification code").fill(await freshCode(email, readFileSync(keyFile(email), "utf8").trim()));
  }
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/mfa"));
  await expect(page).not.toHaveURL(/\/mfa/);
}

export const VIEWER = "viewer@hartley-webb.example.test";
export const VIEWER_STATE = join(OUT, "viewer.state.json");
