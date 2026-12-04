import { expect, test } from "@playwright/test";

test("hero is plain and white: type, colours, buttons, three lines", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  const css = (sel: string, prop: string) => (sel ? hero.locator(sel).first() : hero).evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
  expect(await css("", "background-color")).toBe("rgba(0, 0, 0, 0)");
  expect(await css("h1", "font-size")).toBe("56px");
  expect(await css("h1", "color")).toBe("rgb(20, 24, 31)");
  expect(await css(".mk-hero-lead", "color")).toBe("rgb(58, 67, 80)");
  const button = hero.getByRole("link", { name: "Request a walkthrough" });
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(35, 64, 122)");
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  expect(await hero.getByRole("link", { name: /See how it works/ }).evaluate((el) => getComputedStyle(el).color)).toBe("rgb(35, 64, 122)");
  await expect(hero.locator(".mk-hero-lines li")).toHaveText([
    "Every invoice is checked against your records before it reaches Xero.",
    "Changed bank details are flagged before you pay.",
    "Nothing posts until a named person approves.",
  ]);
  const lineSize = parseFloat(await css(".mk-hero-lines li", "font-size"));
  expect(lineSize).toBeLessThanOrEqual(parseFloat(await css(".mk-hero-lead", "font-size")));
  expect(await css(".mk-hero-lines li", "color")).toBe("rgb(91, 101, 114)");
  expect(await css(".mk-hero-note", "color")).toBe("rgb(91, 101, 114)");
  expect(parseFloat(await css(".mk-hero-note", "font-size"))).toBeLessThan(lineSize);
  // How it works is the one blue band; the sections around it are not blue.
  const bg = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await bg("#how-it-works")).toBe("rgb(35, 64, 122)");
  expect(await bg("#checks")).not.toBe("rgb(35, 64, 122)");
  expect(await page.locator("#how-it-works h2").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  expect(await page.locator(".mk-step p").first().evaluate((el) => getComputedStyle(el).color)).toBe("rgb(201, 211, 232)");
  expect(await page.locator(".mk-step-n").first().evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  // 64 px between the band heading and the columns (it was 40).
  const h2 = (await page.locator("#how-it-works h2").boundingBox())!;
  const cols = (await page.locator(".mk-steps").boundingBox())!;
  expect(cols.y - (h2.y + h2.height)).toBe(64);
});

test("header: Log in is set apart from Security", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const security = (await page.locator(".mk-nav-desktop a", { hasText: "Security" }).boundingBox())!;
  const login = (await page.locator("a.mk-login-desktop").boundingBox())!;
  expect(login.x - (security.x + security.width)).toBeGreaterThanOrEqual(40);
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
