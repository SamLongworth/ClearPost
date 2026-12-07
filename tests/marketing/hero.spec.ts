import { expect, test } from "@playwright/test";

test("hero: big confident type, the subline, the primary button and the link", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  const css = (sel: string, prop: string) => (sel ? hero.locator(sel).first() : hero).evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
  await expect(hero.locator("h1")).toHaveText("Every supplier invoice checked before you pay it.");
  await expect(hero.locator(".mk-hero-lead")).toHaveText("Clearpost reads each supplier invoice, runs five checks and holds anything wrong for a named approver.");
  expect(await css("", "background-color")).toBe("rgba(0, 0, 0, 0)");
  expect(await css("h1", "font-size")).toBe("72px");
  expect(await css("h1", "font-weight")).toBe("600");
  expect(await css("h1", "color")).toBe("rgb(20, 24, 31)");
  expect(await css(".mk-hero-lead", "font-size")).toBe("22px");
  expect(await css(".mk-hero-lead", "color")).toBe("rgb(58, 67, 80)");
  const button = hero.getByRole("link", { name: "Request a walkthrough" });
  await expect(button).toHaveAttribute("href", "#walkthrough");
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(35, 64, 122)");
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");
  const link = hero.getByRole("link", { name: /See how it works/ });
  await expect(link).toHaveAttribute("href", "#how-it-works");
  expect(await link.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(35, 64, 122)");
  // No "AI" in the hero's own words (the product fragment under it is the app's text).
  expect(await hero.locator(".mk-hero-text").innerText()).not.toMatch(/\bAI\b/);
});

test("section headings are 48 px and weight 600 on a desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const h2 = page.locator("#how-title");
  expect(await h2.evaluate((el) => getComputedStyle(el).fontSize)).toBe("48px");
  expect(await h2.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
});

test("black and white: no coloured bands, ink blue only on the primary button, the logo and links", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const stray = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll(".mk *")) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg === "rgba(0, 0, 0, 0)" || bg === "rgb(255, 255, 255)" || bg === "rgb(250, 251, 252)") continue;
      if (el.closest(".mk-frag")) continue; // the app's own components, in the app's own colours
      if (el.closest(".mk-ill")) continue; // the features illustrations: status colours for the flags they show, ink lines
      if (el.matches(".mk-hero-frame")) continue; // the app's page colour behind the fragment
      const cls = (el as HTMLElement).className?.toString() ?? "";
      const allowed =
        (bg === "rgb(35, 64, 122)" && el.closest("a.mk-btn, button.mk-btn")) || // the primary button
        /mk-tile-square|mk-square/.test(cls) || // the checks' coloured squares
        (bg === "rgb(238, 240, 243)" && /\bmk-product\b/.test(cls)) || // the light grey panel behind a product screenshot
        el.closest(".mk-form-summary, .mk-overlay"); // none shown at load
      if (!allowed) out.push(`${el.tagName}.${cls} ${bg}`);
    }
    return out;
  });
  expect(stray).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".mk")!).backgroundColor)).toBe("rgb(255, 255, 255)");
  // Sections are separated by a 1px #E2E5E9 line.
  const borders = await page.locator("main > section + section:not(#see-it):not(#features)").evaluateAll((els) => els.map((e) => `${getComputedStyle(e).borderTopWidth} ${getComputedStyle(e).borderTopColor}`));
  expect(borders.length).toBeGreaterThanOrEqual(4);
  for (const b of borders) expect(b).toBe("1px rgb(226, 229, 233)");
  // How it works: white and
  expect(await page.locator("#how-it-works").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  // drawn: numbered squares joined by a #CBD1D8 line, static.
  expect(await page.locator(".mk-step").nth(0).evaluate((el) => getComputedStyle(el, "::before").backgroundColor)).toBe("rgb(203, 209, 216)");
  expect(await page.locator(".mk-step-n").nth(1).evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(20, 24, 31)");
  expect(await page.locator("#how-it-works").evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  // The header sits on a hairline, not a coloured line.
  expect(await page.locator(".mk-header").evaluate((el) => `${getComputedStyle(el).borderBottomWidth} ${getComputedStyle(el).borderBottomColor}`)).toBe("1px rgb(226, 229, 233)");
});

test("header: How it works, Features, Security, then Log in set apart, then the button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.locator(".mk-nav-desktop a")).toHaveText(["How it works", "Features", "Security"]);
  expect(await page.locator(".mk-nav-desktop a").evaluateAll((els) => els.map((e) => e.getAttribute("href")))).toEqual(["#how-it-works", "#features", "#security"]);
  const security = (await page.locator(".mk-nav-desktop a", { hasText: "Security" }).boundingBox())!;
  const login = (await page.locator("a.mk-login-desktop").boundingBox())!;
  expect(login.x - (security.x + security.width)).toBeGreaterThanOrEqual(40);
  await expect(page.locator(".mk-header a.mk-btn")).toHaveAttribute("href", "#walkthrough");
});

test("hero has no images and no motion", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  await expect(hero.locator("img")).toHaveCount(0);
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
    expect(await lastLineShare(".mk-hero-lead")).toBeGreaterThan(0.3);
  });
}
