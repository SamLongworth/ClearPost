import { expect, test } from "@playwright/test";
import { cropTests, rowsFilled } from "./support/bentoChecks";

// The features grid with every flag on: tile 5 (email in) shows, the ticker gains its two company facts, and
// benefit tile 3 switches to the email wording.

const IDS = ["audit", "bank", "checks", "approvers", "email", "xero", "search"];

test("seven tiles: 7+5, 5+7, 4+4+4 on a desktop; no gaps at any width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.locator(".mk-bento-tile")).toHaveCount(7);
  expect((await rowsFilled(page)).map((r) => r.ids)).toEqual(["audit,bank", "checks,approvers", "email,xero,search"]);
  for (const width of [1280, 1100, 1024, 768, 640, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    for (const r of await rowsFilled(page)) {
      expect(r.fromLeft, `${width}: ${r.ids}`).toBe(0);
      expect(r.toRight, `${width}: ${r.ids}`).toBe(0);
    }
  }
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  expect((await rowsFilled(page)).map((r) => r.ids)).toEqual(["audit", "bank,checks", "approvers", "email,xero", "search"]);
});

test("the other flagged claims: email wording on benefit tile 3, ICO and insurance on the ticker", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".mk-benefit[data-tile='xero'] .mk-benefit-title")).toHaveText("From email to Xero, end to end");
  await expect(page.locator(".mk-ticker ul").first()).toContainText("ICO registered");
  await expect(page.locator(".mk-ticker ul").first()).toContainText("Professional indemnity insurance");
});

cropTests(IDS, true);
