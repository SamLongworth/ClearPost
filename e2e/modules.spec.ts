import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { DEV_PASSWORD, signIn } from "./support/auth";
import { localSupabase } from "./support/env";

// Module entitlements: the home screen sends a one-module organisation straight in, and an organisation without
// accounts payable (never granted, or suspended) gets a clear message; its pages, settings and API refuse.
// Each test makes its own organisation and admin, so nothing else in the run is affected.

async function newOrganisation(service: SupabaseClient, label: string, ap: boolean) {
  const id = randomUUID();
  const slug = `e2e-mod-${label}-${id.slice(0, 8)}`;
  const email = `admin-${label}-${id.slice(0, 8)}@modules.example.test`;
  expect((await service.from("tenants").insert({ id, name: `Modules ${label} Ltd`, slug })).error).toBeNull();
  const { data: user, error } = await service.auth.admin.createUser({ email, password: DEV_PASSWORD, email_confirm: true, user_metadata: { full_name: `Admin ${label}` } });
  expect(error).toBeNull();
  expect((await service.from("memberships").insert({ user_id: user.user!.id, tenant_id: id, role: "admin" })).error).toBeNull();
  if (ap) await setAp(service, slug, "active");
  return { id, slug, email };
}
async function setAp(service: SupabaseClient, slug: string, status: "active" | "suspended") {
  const { error } = await service.rpc("operator_set_entitlement", { p_tenant_slug: slug, p_module: "ap", p_status: status, p_starts_on: null, p_ends_on: null, p_operator: "e2e", p_reason: `e2e: ${status}` });
  expect(error).toBeNull();
}

test("one module: straight into accounts payable, no Home link, and the query string survives", async ({ page }) => {
  const sb = localSupabase();
  const service = createClient(sb.url, sb.serviceKey, { auth: { persistSession: false } });
  const org = await newOrganisation(service, "one", true);
  await signIn(page, org.email);
  await page.goto("/");
  await expect(page).toHaveURL(/\/payables$/);
  await expect(page.getByRole("heading", { name: "Accounts payable" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Primary" });
  await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/payables");
  await expect(nav.getByRole("link", { name: "Home" })).toHaveCount(0);
  await page.goto("/?xero=state");
  await expect(page).toHaveURL(/\/payables\?xero=state$/);

  // Suspended: the same person now gets the message, and the module's pages refuse. Reactivated: back again.
  await setAp(service, org.slug, "suspended");
  await page.goto("/");
  await expect(page).toHaveURL(/\/no-modules$/);
  await page.goto("/review-queue");
  await expect(page).toHaveURL(/\/no-modules$/);
  await setAp(service, org.slug, "active");
  await page.goto("/");
  await expect(page).toHaveURL(/\/payables$/);
});

test("no module: a clear message; accounts payable pages, settings and API refuse", async ({ page }) => {
  const sb = localSupabase();
  const service = createClient(sb.url, sb.serviceKey, { auth: { persistSession: false } });
  const org = await newOrganisation(service, "none", false);
  await signIn(page, org.email);
  await page.goto("/");
  await expect(page).toHaveURL(/\/no-modules$/);
  await expect(page.getByRole("heading", { name: "No modules switched on" })).toBeVisible();
  await expect(page.getByText("Your data has not been deleted.")).toBeVisible();
  await expect(page.getByText(/To switch a module on/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  for (const path of ["/payables", "/review-queue", "/suppliers", "/settings/email-intake", "/settings/budget-holders", "/settings/metrics", "/settings/errors"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/no-modules$/);
  }
  // Organisation-wide pages still work, without the accounts payable links.
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Team" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Email intake" })).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Primary" });
  await expect(nav.getByRole("link", { name: "Review queue" })).toHaveCount(0);

  const res = await page.request.post("/api/invoices/upload/start", { data: { name: "x.pdf", size: 100, type: "application/pdf" } });
  expect(res.status()).toBe(403);
  const sync = await page.request.post("/api/xero/sync", { headers: { origin: new URL(page.url()).origin } });
  expect(sync.status()).toBe(403);
});
