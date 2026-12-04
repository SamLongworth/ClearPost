import { expect, test } from "@playwright/test";

test("hero is a plain ink blue band: type, buttons, three lines", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  expect(await hero.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(35, 64, 122)");
  expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).fontSize)).toBe("56px");
  expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  expect(await hero.locator(".mk-hero-lead").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(201, 211, 232)");
  const button = hero.getByRole("link", { name: "Request a walkthrough" });
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(35, 64, 122)");
  await expect(hero.locator(".mk-hero-lines li")).toHaveText([
    "Every invoice is checked against your records before it reaches Xero.",
    "Changed bank details are flagged before you pay.",
    "Nothing posts until a named person approves.",
  ]);
  await expect(hero.getByText("Works with Xero today. Sage is next.")).toBeVisible();
  // How it works is off-white, so two blue bands never touch.
  expect(await page.locator("#how-it-works").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(246, 247, 248)");
});

test("hero has no images, no motion and no pause control", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  await expect(hero.locator("img, svg:not([aria-hidden])")).toHaveCount(0);
  expect(await hero.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(hero.getByRole("button")).toHaveCount(0);
});

for (const width of [1280, 768, 390]) {
  test(`hero text wraps well at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const hero = page.locator("section.mk-hero");
    const lastLineShare = (sel: string) =>
      hero.locator(sel).first().evaluate((el) => {
        // Width of the last line as a share of the widest line: a lone short word on the last line is a bad wrap.
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = [...range.getClientRects()];
        const lines = new Map<number, { l: number; r: number }>();
        for (const r of rects) {
          const key = Math.round(r.top / 4);
          const cur = lines.get(key);
          lines.set(key, { l: Math.min(cur?.l ?? r.left, r.left), r: Math.max(cur?.r ?? r.right, r.right) });
        }
        const widths = [...lines.values()].map((v) => v.r - v.l);
        return widths.length < 2 ? 1 : widths[widths.length - 1] / Math.max(...widths);
      });
    expect(await lastLineShare("h1")).toBeGreaterThan(0.3);
    for (let i = 0; i < 3; i++) expect(await lastLineShare(`.mk-hero-lines li:nth-child(${i + 1})`)).toBeGreaterThan(0.3);
  });
}
