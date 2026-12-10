import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { VIEWER_STATE, signIn } from "./support/auth";
import { localSupabase } from "./support/env";
import { E2E_ADMIN } from "./support/globalSetup";

const OTHER_CO = "00000000-0000-4000-8000-000000000002"; // the admin's organisation (globalSetup)

// Settings > Email intake: admins only; the address with a copy button, the latest Gmail code, the Microsoft 365 note.
test("an admin sees the intake address, copies it, and sees the Gmail code; a viewer cannot open the page", async ({ page, browser }) => {
  const sb = localSupabase();
  const service = createClient(sb.url, sb.serviceKey, { auth: { persistSession: false } });
  const code = String(100000000 + Math.floor(Math.random() * 899999999));
  const { data: msg, error } = await service
    .from("inbound_messages")
    .insert({ tenant_id: OTHER_CO, provider_message_id: `e2e-gmail-${randomUUID()}`, status: "forwarding_confirmation", reason: "Gmail forwarding confirmation code received.", from_address: "forwarding-noreply@google.com" })
    .select("id")
    .single();
  expect(error).toBeNull();
  expect((await service.from("inbound_forwarding_codes").insert({ tenant_id: OTHER_CO, inbound_message_id: msg!.id, code, for_address: "finance@other-co.example.test" })).error).toBeNull();
  const { data: tenant } = await service.from("tenants").select("inbound_token").eq("id", OTHER_CO).single();

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, E2E_ADMIN);
  await page.goto("/settings");
  await page.getByRole("link", { name: "Email intake" }).click();
  await expect(page.getByRole("heading", { name: "Email intake" })).toBeVisible();

  const address = `invoices-${tenant!.inbound_token}@in-e2e.clearpost.example.test`;
  await expect(page.getByTestId("intake-address")).toHaveText(address);
  await page.getByRole("button", { name: "Copy address" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);

  await expect(page.getByTestId("gmail-code")).toHaveText(code);
  await expect(page.getByRole("region", { name: "Microsoft 365" })).toContainText("blocks automatic forwarding to outside addresses by default");
  await expect(page.getByRole("region", { name: "Recent emails" })).toContainText("Gmail confirmation code");
  // A new address: the old one is replaced (after the confirmation), and the page shows the new one.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Get a new address" }).click();
  await expect(page.getByText("Done. Update your forwarding rules")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("intake-address")).not.toHaveText(address);
  await expect(page.getByTestId("intake-address")).toHaveText(/^invoices-[0-9a-f]{32}@in-e2e\.clearpost\.example\.test$/);
  // Optional: a full-page screenshot for review (SCREENSHOT_TO=<folder> npx playwright test emailIntake).
  if (process.env.SCREENSHOT_TO) await page.screenshot({ path: `${process.env.SCREENSHOT_TO}/email-intake.png`, fullPage: true });

  const viewer = await browser.newContext({ storageState: VIEWER_STATE });
  const vp = await viewer.newPage();
  await vp.goto("/settings/email-intake");
  await expect(vp.getByRole("heading", { name: "Email intake" })).toHaveCount(0);
  await expect(vp.getByText(/invoices-[a-f0-9]{32}@/)).toHaveCount(0);
  await viewer.close();
});
