import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { OUT, localSupabase } from "./env";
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

/** Reads the enrolment key shown on screen, saves it for this run, and returns it. */
export async function readEnrolmentKey(page: Page, email: string): Promise<string> {
  const key = (await page.getByText(/Cannot scan\? Enter this key instead:/).locator("span").innerText()).trim();
  writeFileSync(keyFile(email), key);
  return key;
}

/** A fresh one-time code for a user who enrolled in this run (never the code already used). */
export async function nextCode(email: string): Promise<string> {
  if (!existsSync(keyFile(email))) throw new Error(`No authenticator key for ${email} in this run.`);
  return freshCode(email, readFileSync(keyFile(email), "utf8").trim());
}

/**
 * A database client signed in as a seeded user with two-step verification (aal2), for steps the screens do
 * not offer yet. The user must have enrolled through the UI earlier in this run.
 */
export async function aal2Client(email: string, password: string = DEV_PASSWORD): Promise<SupabaseClient> {
  const { url, anonKey } = localSupabase();
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Could not sign in ${email}.`);
  const { data: factors } = await client.auth.mfa.listFactors();
  const factor = factors?.totp?.[0];
  if (!factor) throw new Error(`${email} has no verified authenticator.`);
  const { error: mfaError } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: await nextCode(email) });
  if (mfaError) throw new Error(`Two-step verification failed for ${email}.`);
  return client;
}

export const VIEWER = "viewer@hartley-webb.example.test";
export const VIEWER_STATE = join(OUT, "viewer.state.json");
