import { expect, test } from "@playwright/test";
import { signIn } from "./support/auth";
import { E2E_ADMIN } from "./support/globalSetup";

// The end-to-end run uses `next dev`, so the development-only outbox exists here. That it does not exist
// outside development is proved by tests/unit/devTools.test.ts (proxy and page, NODE_ENV production).
test("in development, /dev/outbox shows the recorded emails", async ({ page }) => {
  await signIn(page, E2E_ADMIN);
  const res = await page.goto("/dev/outbox");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Outbox" })).toBeVisible();
  await expect(page.getByText("Development only. Emails are recorded here and never sent.")).toBeVisible();
});
