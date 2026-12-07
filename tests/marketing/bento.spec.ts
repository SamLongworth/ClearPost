import { expect, test } from "@playwright/test";
import { cropTests, rowsFilled } from "./support/bentoChecks";

// The features grid with tile 5 (email in) gated off, as it ships until live email intake is done.

const IDS = ["audit", "bank", "checks", "approvers", "xero", "search"];

test("heading, six tiles in order, no email tile, and the short list", async ({ page }) => {
  await page.goto("/");
  const section = page.locator("#features");
  await expect(section.locator("#features-title")).toHaveText("Everything between the inbox and Xero.");
  await expect(section.locator(".mk-bento-title")).toHaveText([
    "Printable audit trail",
    "Bank detail change flag",
    "Five checks on every invoice",
    "Named approvers and department approvals",
    "Post to Xero",
    "Search every invoice",
  ]);
  await expect(section.locator("[data-tile='email']")).toHaveCount(0);
  await expect(section.locator(".mk-bento-more li")).toHaveText([
    "Two-step verification for every user",
    "Uploaders can't approve their own invoices",
    "Duplicate detection",
    "PDFs and photos (PNG or JPEG) accepted",
  ]);
  // The header's Features link lands here.
  await expect(page.locator(".mk-nav-desktop a", { hasText: "Features" })).toHaveAttribute("href", "#features");
});

test("reflows with tile 5 off: 7+5, 5+7, 6+6 on a desktop; no gaps at any width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const rows = await rowsFilled(page);
  expect(rows.map((r) => r.ids)).toEqual(["audit,bank", "checks,approvers", "xero,search"]);
  for (const width of [1280, 1100, 1024, 768, 640, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    for (const r of await rowsFilled(page)) {
      expect(r.fromLeft, `${width}: ${r.ids}`).toBe(0);
      expect(r.toRight, `${width}: ${r.ids}`).toBe(0);
    }
  }
  // Tablet: large tiles full width, the others two to a row; with tile 5 off, Xero and search take a row each (the search form is too wide for half).
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  expect((await rowsFilled(page)).map((r) => r.ids)).toEqual(["audit", "bank,checks", "approvers", "xero", "search"]);
});

test("hover darkens a tile's border and changes nothing else", async ({ page }) => {
  await page.goto("/");
  const tile = page.locator(".mk-bento-tile").first();
  const style = () => tile.evaluate((el) => { const s = getComputedStyle(el); return { border: s.borderTopColor, bg: s.backgroundColor, shadow: s.boxShadow, transform: s.transform }; });
  const before = await style();
  await tile.hover();
  await page.waitForTimeout(200);
  const after = await style();
  expect(before.border).toBe("rgb(226, 229, 233)");
  expect(after.border).toBe("rgb(203, 209, 216)");
  expect({ ...after, border: "" }).toEqual({ ...before, border: "" });
});

test("no real person in any fixture: only the sample organisation's names", async ({ page }) => {
  await page.goto("/");
  const text = await page.locator(".mk-frag").evaluateAll((els) => els.map((e) => e.textContent).join(" "));
  expect(text).not.toMatch(/Longworth|Sam\b/);
});

cropTests(IDS, false);
