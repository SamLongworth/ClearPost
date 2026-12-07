import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../e2e/support/auth";
import { OUT, localSupabase } from "../e2e/support/env";

// Proof for a refactor that must not change what a page renders: saves the HTML of the invoice detail screens and
// the approver portal page from the seeded sample organisation, normalised (no nonces, no build ids), so two runs
// (before and after) can be compared with `diff`. Runs only when SNAPSHOT_HTML names an output folder:
//   SNAPSHOT_HTML=<folder> npx playwright test -c playwright.screens.config.ts html-snapshot
// Run it twice on the same data (before and after a change): it only reads. The portal pages need a pending
// approval request in the sample organisation; the end-to-end suite or the app itself can create one.

const DEST = process.env.SNAPSHOT_HTML ? resolve(process.env.SNAPSHOT_HTML) : "";
const HARTLEY_WEBB = "00000000-0000-4000-8000-000000000001";
const APPROVER = "approver@hartley-webb.example.test";
const BUDGET_HOLDER = "budget@hartley-webb.example.test";

test.skip(!DEST, "Set SNAPSHOT_HTML to an output folder to run this.");

async function save(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  const html = await page.locator("main, body").first().evaluate((el) => el.outerHTML);
  const clean = html
    .replace(/ nonce="[^"]*"/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/g, "")
    .replace(/<!-- -->/g, "")
    // React keys a form's action state by the component's place in the tree, so moving markup into a component
    // changes the key (never the action id or what the form does). Compared separately, not as content.
    .replace(/name="\$ACTION_KEY" value="[^"]*"/g, 'name="$$ACTION_KEY" value="(key)"')
    .replace(/></g, ">\n<");
  writeFileSync(join(DEST, `${name}.html`), clean + "\n");
}

test("snapshot the invoice detail and portal pages", async ({ page, browser }) => {
  test.setTimeout(300_000);
  mkdirSync(DEST, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const { url, serviceKey } = localSupabase();
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: users } = await service.auth.admin.listUsers({ perPage: 200 });
  for (const email of [APPROVER, BUDGET_HOLDER]) {
    const user = users?.users.find((u) => u.email === email);
    if (!user) throw new Error(`Seed user ${email} is missing.`);
    const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: user.id });
    for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
  }

  // Every open seeded invoice (each status and banner), plus two posted ones.
  const { data: open } = await service.from("invoices").select("id, invoice_number").eq("tenant_id", HARTLEY_WEBB).neq("status", "posted").order("invoice_number");
  const { data: posted } = await service.from("invoices").select("id, invoice_number").eq("tenant_id", HARTLEY_WEBB).eq("status", "posted").order("invoice_number").limit(2);
  const invoices = [...(open ?? []), ...(posted ?? [])];
  expect(invoices.length).toBeGreaterThan(8);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, APPROVER);
  for (const inv of invoices) {
    await page.goto(`/review-queue/${inv.id}`);
    await expect(page.getByRole("navigation", { name: "Invoice" })).toBeVisible();
    await save(page, `detail-${inv.invoice_number}`);
  }

  // The review queue, as it opens and with a search.
  for (const [name, url] of [["queue", "/review-queue"], ["queue-search", "/review-queue?q=Ashgrove"]]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
    await save(page, name);
  }

  const { data: requests } = await service.from("approval_requests").select("id").eq("tenant_id", HARTLEY_WEBB);
  expect(requests?.length ?? 0).toBeGreaterThan(0);
  const phone = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const bh = await phone.newPage();
  await signIn(bh, BUDGET_HOLDER);
  for (const [i, r] of (requests ?? []).entries()) {
    await bh.goto(`/portal/${r.id}`);
    await expect(bh.getByRole("region", { name: "Invoice" })).toBeVisible();
    await save(bh, `portal-${i}`);
  }
  await bh.goto("/portal/00000000-0000-4000-8000-000000000000");
  await save(bh, "portal-not-available");
  await phone.close();
});
