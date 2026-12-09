import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIEWER_STATE } from "./support/auth";
import { OUT } from "./support/env";
import { FAILED_XERO_MESSAGE } from "./support/globalSetup";
import { contrastProblems, designOffenders, noSideways } from "./support/design";

// The seeded local viewer, signed in with two-step verification by the setup project.
const FLAGGED_ID = "10000000-0000-4000-8000-000000000004"; // AFM-0198, bank details differ
const OTHER_TENANT_ID = "10000000-0000-4000-8000-0000000000f1"; // belongs to Other Co

test.describe("review queue and invoice detail (viewer)", () => {
  test.use({ storageState: VIEWER_STATE });

  test("a failed posting shows the reason but not Xero's own message, and no Retry", async ({ page }) => {
    const run = JSON.parse(readFileSync(join(OUT, "run.json"), "utf8")) as { failedViewerId: string };
    await page.goto(`/review-queue/${run.failedViewerId}`);
    await expect(page.getByRole("alert").filter({ hasText: "Posting to Xero failed" })).toContainText("7400 is archived in Xero");
    await expect(page.getByRole("region", { name: "Posting to Xero" })).toContainText("Posting to Xero failed.");
    await expect(page.getByText("Xero said")).toHaveCount(0);
    await expect(page.getByText(FAILED_XERO_MESSAGE)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry posting" })).toHaveCount(0);
    await page.goto("/settings/errors");
    await expect(page.getByRole("heading", { name: "Errors" })).toHaveCount(0); // admins only
  });

  test("the queue links each invoice to its detail screen", async ({ page }) => {
    await page.goto("/review-queue");
    await expect(page.getByRole("heading", { name: "Review queue" })).toBeVisible();
    await page.getByRole("link", { name: "Ashgrove Facilities Management" }).click();
    await expect(page).toHaveURL(new RegExp(`/review-queue/${FLAGGED_ID}$`));
  });

  test("a flagged invoice shows the reason, the failed check and a blocked approval", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    const crumb = page.getByRole("navigation", { name: "Invoice" });
    await expect(crumb.getByText("AFM-0198")).toBeVisible();
    await expect(crumb.getByText("Flagged")).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Bank details differ" })).toContainText("differ from the account on file");

    const checks = page.getByRole("region", { name: "Checks" });
    await expect(checks.getByRole("listitem").filter({ hasText: "Bank details match supplier record" })).toContainText("Failed");
    await expect(checks.getByRole("listitem").filter({ hasText: "Duplicate invoice" })).toContainText("Passed");

    const approve = page.getByRole("button", { name: "Approve and post draft bill to Xero" });
    await expect(approve).toBeDisabled();
    await expect(page.getByText("Only admins and approvers can approve invoices.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);

    const fields = page.getByRole("region", { name: "Extracted fields" });
    await expect(fields).toContainText("Ashgrove Facilities Management");
    await expect(fields).toContainText("4,320.00");
    await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("held for review");
  });

  test("a viewer cannot change coding", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    await expect(page.getByLabel("Nominal code")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save coding" })).toHaveCount(0);
  });

  test("previous and next move through the queue", async ({ page }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    await expect(page.getByRole("navigation", { name: "Invoice" }).getByText(/^\d+ of \d+$/)).toBeVisible();
    await page.getByRole("link", { name: "Next invoice" }).click();
    await expect(page).not.toHaveURL(new RegExp(FLAGGED_ID));
    await page.getByRole("link", { name: "Previous invoice" }).click();
    await expect(page).toHaveURL(new RegExp(`${FLAGGED_ID}$`));
  });

  test("another tenant's invoice and its file are not found", async ({ page }) => {
    // The page streams behind its loading placeholder, so Next.js has already sent 200 when it finds nothing; it
    // then shows "not found", marked noindex. What matters: nothing of the invoice is shown.
    const res = await page.goto(`/review-queue/${OTHER_TENANT_ID}`);
    expect([200, 404]).toContain(res?.status());
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByText("belongs to another organisation")).toBeVisible();
    expect(await page.locator('meta[name="robots"]').first().getAttribute("content")).toContain("noindex");
    await expect(page.getByTestId("page-loading")).toHaveCount(0);
    const file = await page.request.get(`/api/invoices/${OTHER_TENANT_ID}/file`);
    expect(file.status()).toBe(404);
  });

  test("the queue and the detail screen follow the design rules: no shadows, gradients or rounded pills", async ({ page }) => {
    for (const path of ["/review-queue", `/review-queue/${FLAGGED_ID}`]) {
      await page.goto(path);
      expect(await designOffenders(page), path).toEqual([]);
    }
  });

  test("the black frame, header band and table header keep text readable (4.5:1)", async ({ page }) => {
    await page.goto("/review-queue");
    // Navigation (active and inactive), the frame's own text, the dark table header, the number strip.
    expect(await contrastProblems(page, 'nav[aria-label="Primary"] a, header button, header span, thead th, dl[aria-label="Invoices now"] dt, dl[aria-label="Invoices now"] dd')).toEqual([]);
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    expect(await contrastProblems(page, 'nav[aria-label="Invoice"] a, nav[aria-label="Invoice"] span, nav[aria-label="Invoice"] dt, nav[aria-label="Invoice"] dd')).toEqual([]);
  });

  test("the number strip shows real counts, and only the flagged count is coloured", async ({ page }) => {
    await page.goto("/review-queue");
    const strip = page.locator('dl[aria-label="Invoices now"]');
    await expect(strip.locator("dt")).toHaveText(["Waiting for approval", "Flagged", "On hold", "Posted this week"]);
    const figures = strip.locator("dd.order-1");
    await expect(figures).toHaveCount(4);
    for (const text of await figures.allInnerTexts()) expect(text).toMatch(/^[\d,]+$/);
    // The seeded sample organisation includes flagged invoices (AFM-0198), so the flagged figure is red and
    // the other three share the ink colour.
    const colours = await figures.evaluateAll((els) => els.map((d) => getComputedStyle(d).color));
    expect(colours[1]).not.toBe(colours[0]);
    expect(new Set([colours[0], colours[2], colours[3]]).size).toBe(1);
  });

  test("find invoices by supplier or invoice number, across all dates and statuses, and open one with its audit trail", async ({ page }) => {
    await page.goto("/review-queue");
    const search = page.getByRole("search", { name: "Find invoices" });
    const body = page.locator("tbody tr");

    // By supplier: every row is that supplier's, and the subtitle says it is a search over everything.
    await search.getByLabel("Supplier or invoice number").fill("ashgrove");
    await search.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/\/review-queue\?q=ashgrove$/);
    await expect(page.getByText(/matching "ashgrove", across all dates and statuses/)).toBeVisible();
    await expect(body.first()).toContainText("Ashgrove Facilities Management");
    for (const row of await body.all()) await expect(row).toContainText("Ashgrove Facilities Management");

    // By invoice number: exactly that invoice.
    await search.getByLabel("Supplier or invoice number").fill("AFM-0198");
    await search.getByRole("button", { name: "Search" }).click();
    await expect(body).toHaveCount(1);
    await expect(body.first()).toContainText("AFM-0198");

    // Nothing found says so; Clear search returns to the queue.
    await page.goto("/review-queue?q=No%20such%20supplier%20anywhere");
    await expect(page.getByText('No invoices match "No such supplier anywhere" in this view.')).toBeVisible();
    await page.getByRole("link", { name: "Clear search" }).click();
    await expect(page).toHaveURL(/\/review-queue$/);

    // Open the invoice from a search: its audit trail is there, and its band links back to the supplier's invoices.
    await page.goto("/review-queue?q=AFM-0198");
    await body.first().getByRole("link", { name: "Ashgrove Facilities Management" }).click();
    await expect(page.getByRole("region", { name: "Audit trail" })).toContainText("AFM-0198 held for review");
    await page.getByRole("link", { name: "All invoices from this supplier" }).click();
    await expect(page).toHaveURL(/\/review-queue\?q=Ashgrove/);
    await expect(body.first()).toContainText("Ashgrove Facilities Management");
  });

  test("the supplier and invoice columns sort A to Z, then Z to A, then back to newest first", async ({ page }) => {
    await page.goto("/review-queue");
    const header = page.getByRole("columnheader", { name: /Supplier/ });
    const suppliers = async () => (await page.locator("tbody tr td:nth-child(2)").allInnerTexts()).map((t) => t.trim());
    const collator = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });

    await expect(header).toHaveAttribute("aria-sort", "none");
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const asc = await suppliers();
    expect(asc).toEqual([...asc].sort(collator.compare));
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    const desc = await suppliers();
    expect(desc).toEqual([...desc].sort(collator.compare).reverse());
    await header.getByRole("button").click();
    await expect(header).toHaveAttribute("aria-sort", "none");

    const invoiceHeader = page.getByRole("columnheader", { name: /Invoice/ });
    await invoiceHeader.getByRole("button").click();
    await expect(invoiceHeader).toHaveAttribute("aria-sort", "ascending");
  });

  test("export the audit trail: CSV download and print view, each recorded on the trail", async ({ page, context }) => {
    await page.goto(`/review-queue/${FLAGGED_ID}`);
    const trail = page.getByRole("region", { name: "Audit trail" });

    // CSV: downloaded with the agreed name, UTF-8 with a BOM, the header facts and the events.
    const [download] = await Promise.all([page.waitForEvent("download"), trail.getByRole("link", { name: "Download CSV" }).click()]);
    expect(download.suggestedFilename()).toMatch(/^clearpost-audit-AFM-0198-\d{4}-\d{2}-\d{2}\.csv$/);
    const bytes = readFileSync((await download.path())!);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const csv = bytes.toString("utf8");
    expect(csv).toContain('"Audit trail","Sample data"');
    expect(csv).toContain('"Supplier","Ashgrove Facilities Management"');
    expect(csv).toContain('"Invoice number","AFM-0198"');
    expect(csv).toContain('"Current status","Flagged"');
    expect(csv).toContain('"Exported by","');
    expect(csv).toContain('"Time (UTC, ISO 8601)","Time (London)","Event","Details","Who","Status before","Status after","Comment or note"');
    expect(csv).toContain("AFM-0198 held for review: bank details differ");
    expect(csv).toContain('"System"');

    // Print view: its own clean page, without the app frame, with the same facts and the trail.
    const print = await context.newPage();
    await print.goto(`/print/invoices/${FLAGGED_ID}/audit`);
    await expect(print.getByRole("heading", { name: "Ashgrove Facilities Management, invoice AFM-0198" })).toBeVisible();
    await expect(print.getByRole("button", { name: "Print" })).toBeVisible();
    await expect(print.getByText("Sample data", { exact: true })).toBeVisible();
    await expect(print.getByRole("navigation", { name: "Primary" })).toHaveCount(0); // no app frame
    await expect(print.getByRole("columnheader", { name: "Comment or note" })).toBeVisible();
    await expect(print.getByRole("cell", { name: "AFM-0198 held for review: bank details differ" })).toBeVisible();
    // The CSV export, made a moment ago, is already on the printed trail: its latest row (earlier runs of
    // this test leave earlier exports on this seeded invoice; this page's own opening is recorded after it is read).
    await expect(print.locator("tbody tr").last()).toContainText("Audit trail exported as CSV");
    // Printed: the Print button is hidden.
    await print.emulateMedia({ media: "print" });
    await expect(print.getByRole("button", { name: "Print" })).toBeHidden();
    await print.close();

    // Both exports now appear on the invoice's own audit trail.
    await page.reload();
    await expect(trail).toContainText("Audit trail exported as CSV");
    await expect(trail).toContainText("Audit trail opened for printing");
  });

  test("at 390 pixels wide, the staff pages do not scroll sideways (the navigation scrolls in its own row)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/review-queue", `/review-queue/${FLAGGED_ID}`, "/"]) {
      await page.goto(path);
      await expect.poll(() => noSideways(page), { message: path }).toBe(true);
    }
    // Every navigation link is still there, in its own scrolling row.
    await page.goto("/review-queue");
    for (const name of ["Overview", "Review queue", "Suppliers", "Activity log", "Settings"]) {
      await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name })).toHaveCount(1);
    }
  });
});
