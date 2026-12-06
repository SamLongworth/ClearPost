import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { aal2Client, signIn } from "../e2e/support/auth";
import { OUT, localSupabase } from "../e2e/support/env";

// Retakes the marketing screenshots (npm run marketing:screens). Safeguards, because these end up on a public page:
//  - local Supabase only (localSupabase refuses anything else) and the seeded sample organisation, Hartley & Webb;
//  - every capture first checks that the page shows the "Sample data" label, and that no test or e2e data (the
//    names the end-to-end tests create, a .test address, a dev password) is anywhere on it;
//  - the documents shown are synthetic invoices drawn here from the seeded figures (PDFs drawn in the browser), never uploaded files; the development-only Next.js badge is hidden.
// 2x device scale, a 1040 px wide window so a full-width capture is shown at its natural size in the 1040 px
// frame on the landing page (text stays at the size the app draws it, never scaled down).
// Output: public/marketing/product/*.png and manifest.json (CSS pixel sizes, read by lib/marketing/product.ts).

const DEST = process.env.SCREENS_DEST ? resolve(process.env.SCREENS_DEST) : resolve("public", "marketing", "product");
const HARTLEY_WEBB = "00000000-0000-4000-8000-000000000001";
const FLAGGED = { id: "10000000-0000-4000-8000-000000000004", number: "AFM-0198", supplier: "Ashgrove Facilities Management", net: 3600, vat: 720, gross: 4320, address: "Unit 4, Ashgrove Park, Leeds LS12 1AB" };
const READY = { id: "10000000-0000-4000-8000-000000000001", number: "BP-20481", supplier: "Brightwell Packaging Ltd", net: 1240, vat: 248, gross: 1488, address: "12 Mill Lane, Bolton BL1 2AA" };
const PORTAL = { id: "10000000-0000-4000-8000-000000000003", number: "MO-5521", supplier: "Marlowe Office Supplies", net: 214.9, vat: 42.98, gross: 257.88, address: "8 Station Road, Derby DE1 1AA" };
const APPROVER = "approver@hartley-webb.example.test";
const ADMIN = "admin@hartley-webb.example.test";
const BUDGET_HOLDER = "budget@hartley-webb.example.test";

// Anything that would show this is test data and not the seeded sample organisation.
const TEST_DATA = /E2E-|Fenbrook|Larkfield|Other Co|Northgate|example\.test|clearpost-dev|\bplaywright\b/i;

const manifest: Record<string, { width: number; height: number }> = {};

type Inv = { id: string; number: string; supplier: string; net: number; vat: number; gross: number; address: string };

/** A plain one-page invoice (PDF), drawn in the browser from the seeded figures. */
async function invoicePdf(browser: Browser, inv: Inv, daysAgo: number): Promise<Buffer> {
  const page = await browser.newPage();
  const date = new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const f2 = (n: number) => n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await page.setContent(`<body style="margin:0;background:#fff;color:#14181F;font-family:Arial,Helvetica,sans-serif">
    <div style="padding:72px">
      <div style="font-size:22px;font-weight:700">${inv.supplier}</div>
      <div style="margin-top:6px;font-size:13px">${inv.address}</div>
      <div style="margin-top:72px;font-size:34px;font-weight:700">Invoice</div>
      <table style="margin-top:20px;font-size:14px;line-height:24px"><tr><td style="width:150px">Invoice number</td><td>${inv.number}</td></tr><tr><td>Date</td><td>${date}</td></tr><tr><td>Bill to</td><td>Hartley &amp; Webb Ltd</td></tr></table>
      <table style="margin-top:44px;width:100%;border-collapse:collapse;font-size:14px">
        <tr style="border-bottom:1px solid #999"><th style="text-align:left;padding:8px 0">Description</th><th style="text-align:right;padding:8px 0">Amount</th></tr>
        <tr style="border-bottom:1px solid #999"><td style="padding:14px 0">Services and supplies, as agreed</td><td style="text-align:right">${f2(inv.net)}</td></tr>
      </table>
      <table style="margin:28px 0 0 auto;font-size:14px;line-height:28px"><tr><td style="width:130px">Net</td><td style="text-align:right">${f2(inv.net)}</td></tr><tr><td>VAT at 20%</td><td style="text-align:right">${f2(inv.vat)}</td></tr><tr style="font-weight:700;font-size:16px"><td>Total due</td><td style="text-align:right">GBP ${f2(inv.gross)}</td></tr></table>
    </div></body>`);
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  await page.close();
  return pdf;
}

async function attachDocument(service: SupabaseClient, browser: Browser, inv: Inv, daysAgo: number) {
  const path = `${HARTLEY_WEBB}/${inv.id}`;
  const up = await service.storage.from("invoices").upload(path, await invoicePdf(browser, inv, daysAgo), { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error(`Could not store the sample document for ${inv.number}.`);
  const { error } = await service.from("invoices").update({ file_path: path }).eq("id", inv.id).eq("tenant_id", HARTLEY_WEBB);
  if (error) throw new Error(`Could not attach the sample document to ${inv.number}.`);
}

/** The page must be the sample organisation and nothing that looks like test data. */
async function assertSample(page: Page, what: string, labelShown = true) {
  // The portal has no header label; where the app shows it, it must be there.
  if (labelShown) await expect(page.getByText("Sample data").first(), `${what}: the Sample data label`).toBeVisible();
  const text = await page.locator("body").innerText();
  const hit = text.match(TEST_DATA);
  expect(hit?.[0] ?? null, `${what}: test data on the page`).toBeNull();
}

async function save(name: string, shot: (path: string) => Promise<Buffer>, size: () => Promise<{ width: number; height: number }>) {
  mkdirSync(DEST, { recursive: true });
  await shot(join(DEST, `${name}.png`));
  manifest[name] = await size();
}

async function saveElement(name: string, el: Locator, pad = 0) {
  const box = await el.boundingBox();
  if (!box) throw new Error(`${name}: nothing to capture.`);
  const page = el.page();
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const clip = { x, y, width: Math.ceil(box.x + box.width + pad) - x, height: Math.ceil(box.y + box.height + pad) - y };
  await save(name, (path) => page.screenshot({ path, clip, animations: "disabled" }), async () => ({ width: Math.round(clip.width), height: Math.round(clip.height) }));
}

async function saveViewport(name: string, page: Page, height: number) {
  const width = page.viewportSize()!.width;
  await save(name, (path) => page.screenshot({ path, clip: { x: 0, y: 0, width, height }, animations: "disabled" }), async () => ({ width, height }));
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
}

test("retake the marketing screenshots", async ({ page, browser }) => {
  mkdirSync(OUT, { recursive: true });
  const { url, serviceKey } = localSupabase();
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Fresh authenticators for the three sample users (a key is only known to the run that enrolled it).
  const { data: users } = await service.auth.admin.listUsers({ perPage: 200 });
  for (const email of [APPROVER, ADMIN, BUDGET_HOLDER]) {
    const user = users?.users.find((u) => u.email === email);
    if (!user) throw new Error(`Seed user ${email} is missing: run supabase db reset.`);
    const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: user.id });
    for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
  }

  // Synthetic documents for the three invoices shown, drawn from the seeded figures.
  await attachDocument(service, browser, FLAGGED, 4);
  await attachDocument(service, browser, READY, 3);
  await attachDocument(service, browser, PORTAL, 4);

  // The sample invoice shown with its approval bar needs a supplier linked to a (pretend) Xero contact, as a
  // connected organisation would have after a sync; the seed has none.
  const { data: supplier, error: supErr } = await service
    .from("suppliers")
    .upsert({ tenant_id: HARTLEY_WEBB, xero_contact_id: "sample-brightwell-packaging", name: READY.supplier, is_supplier: true }, { onConflict: "tenant_id,xero_contact_id" })
    .select("id")
    .single();
  if (supErr || !supplier) throw new Error("Could not create the sample supplier.");
  const { error: linkErr } = await service.from("invoices").update({ supplier_id: supplier.id }).eq("id", READY.id).eq("tenant_id", HARTLEY_WEBB);
  if (linkErr) throw new Error("Could not link the sample supplier.");

  // ---- the approver: queue, flagged invoice, cropped details, action bar
  await signIn(page, APPROVER);
  const hideDevBadge = () => page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

  // The queue is wider than the invoice screens: a 1280 px window, so the whole table fits.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/review-queue");
  await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
  await hideDevBadge();
  await settle(page);
  await assertSample(page, "review queue");
  await saveViewport("review-queue", page, 700);

  // The invoice screens: a 1040 px window, tall, so nothing sticky sits over a crop.
  await page.setViewportSize({ width: 1040, height: 2200 });
  await page.goto(`/review-queue/${FLAGGED.id}`);
  await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(FLAGGED.number)).toBeVisible();
  await hideDevBadge();
  await expect(page.locator("iframe[src*='/file']")).toBeVisible({ timeout: 30_000 });
  await settle(page);
  await page.waitForTimeout(2000); // the document paints after it loads
  await assertSample(page, "flagged invoice");
  if (process.env.SCREENS_DEBUG) await page.screenshot({ path: join(DEST, "_flagged-full.png"), fullPage: true });
  await saveViewport("invoice-detail", page, 760);

  // The banner and the failed check row under it, stacked on the app background (they sit apart on the screen).
  {
    const banner = await page.getByRole("alert").filter({ hasText: "Bank details differ" }).screenshot({ animations: "disabled" });
    const row = await page.getByRole("region", { name: "Checks" }).getByRole("listitem").filter({ hasText: "Bank details match supplier record" }).screenshot({ animations: "disabled" });
    const [mb, mr] = await Promise.all([sharp(banner).metadata(), sharp(row).metadata()]);
    const w = Math.max(mb.width!, mr.width!);
    const gap = 24;
    const h = mb.height! + gap + mr.height!;
    mkdirSync(DEST, { recursive: true });
    await sharp({ create: { width: w, height: h, channels: 3, background: "#FAFBFC" } })
      .composite([{ input: banner, left: 0, top: 0 }, { input: row, left: 0, top: mb.height! + gap }])
      .png()
      .toFile(join(DEST, "bank-details.png"));
    manifest["bank-details"] = { width: Math.round(w / 2), height: Math.round(h / 2) };
  }
  await saveElement("checks", page.getByRole("region", { name: "Checks" }));

  // The action bar lays out properly from about 1200 px, so it is taken in a 1280 px window; the crop is its left part
  // (the comment box, the approve button and what approving does).
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/review-queue/${READY.id}`);
  await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(READY.number)).toBeVisible();
  await hideDevBadge();
  await settle(page);
  await assertSample(page, "ready invoice");
  const approve = page.getByRole("button", { name: "Approve and post draft bill to Xero" });
  await expect(approve).toBeEnabled();
  const bar = approve.locator("xpath=ancestor::*[contains(@class,\"sticky\") or contains(@class,\"fixed\")][1]");
  const box = (await bar.boundingBox())!;
  await save("approval-bar", (path) => page.screenshot({ path, clip: { x: 0, y: Math.floor(box.y), width: 760, height: Math.ceil(box.height) }, animations: "disabled" }), async () => ({ width: 760, height: Math.ceil(box.height) }));

  // ---- the approver portal: a budget holder on the same sample organisation, on a phone
  const ap = await aal2Client(APPROVER);
  const holder = users?.users.find((u) => u.email === BUDGET_HOLDER);
  if (!holder) throw new Error("The sample budget holder is missing: run supabase db reset.");
  const { data: dept } = await service.from("departments").select("id").eq("tenant_id", HARTLEY_WEBB).eq("name", "Marketing").single();
  // Reuse the pending request from an earlier run, if there is one.
  const { data: pending } = await service.from("approval_requests").select("id").eq("invoice_id", PORTAL.id).eq("state", "pending").maybeSingle();
  let requestId = pending?.id as string | undefined;
  if (!requestId) {
    const request = await ap.rpc("request_department_approval", { p_invoice: PORTAL.id, p_assignee: holder.id, p_department: dept!.id, p_note: "Over the usual event budget" });
    expect(request.error, request.error?.message).toBeNull();
    requestId = request.data as string;
  }

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const bh = await phone.newPage();
  await signIn(bh, BUDGET_HOLDER);
  await bh.goto(`/portal/${requestId}`);
  await expect(bh.getByText(PORTAL.number).first()).toBeVisible();
  await bh.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await settle(bh);
  await assertSample(bh, "portal", false);
  await saveViewport("portal", bh, 844);
  await phone.close();

  writeFileSync(join(DEST, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
});
