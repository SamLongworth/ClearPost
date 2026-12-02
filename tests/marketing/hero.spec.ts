import { expect, test, type Page } from "@playwright/test";

const seqText = (page: Page) => page.locator(".mk-seq");

test("hero is an ink blue band with the specified type and buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  expect(await hero.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(35, 64, 122)");
  expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).fontSize)).toBe("56px");
  expect(await hero.locator(".mk-hero-lead").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(201, 211, 232)");
  const button = hero.getByRole("link", { name: "Request a walkthrough" });
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(35, 64, 122)");
  // How it works is off-white, so two blue bands never touch.
  expect(await page.locator("#how-it-works").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(246, 247, 248)");
});

test("desktop: the example sits right of the copy, inside the band, with no bleed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const text = (await page.locator(".mk-hero-text").boundingBox())!;
  const seq = (await seqText(page).boundingBox())!;
  const hero = (await page.locator("section.mk-hero").boundingBox())!;
  expect(seq.x).toBeGreaterThanOrEqual(text.x + text.width);
  expect(seq.width).toBe(600);
  expect(seq.y + seq.height).toBeLessThanOrEqual(hero.y + hero.height);
  await expect(page.locator(".mk-seq-tag")).toHaveText("Sample data");
});

test("every piece of text in the frame is at least 14 px on desktop, and only opacity and transform animate", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const small = await page.locator(".mk-seq").evaluate((root) => {
    const bad: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!(n.textContent ?? "").trim()) continue;
      const px = parseFloat(getComputedStyle(n.parentElement!).fontSize);
      if (px < 14) bad.push(`${px}px ${n.textContent!.trim().slice(0, 30)}`);
    }
    return bad;
  });
  expect(small).toEqual([]);
  const props = await page.evaluate(() => {
    const names = new Set<string>();
    for (const a of document.getAnimations()) for (const k of (a.effect as KeyframeEffect).getKeyframes()) for (const key of Object.keys(k)) if (!["offset", "easing", "composite", "computedOffset"].includes(key)) names.add(key);
    return [...names].sort();
  });
  expect(props).toEqual(["opacity", "transform"]);
});

test("it loops, can be paused, and the layout never moves while it plays", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const box0 = await seqText(page).boundingBox();
  const pause = page.getByRole("button", { name: "Pause animation" });
  await expect(pause).toBeVisible();
  const state = () => page.evaluate(() => document.getAnimations().map((a) => a.playState).join());
  expect(await state()).toContain("running");
  await pause.click();
  await expect(page.getByRole("button", { name: "Play animation" })).toHaveAttribute("aria-pressed", "true");
  expect(await state()).not.toContain("running");
  await page.getByRole("button", { name: "Play animation" }).click();
  for (const t of [3600, 11100, 22200, 26400]) {
    await page.evaluate((ms) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms; }), t);
    expect(await seqText(page).boundingBox()).toEqual(box0);
  }
  const loop = await page.evaluate(() => document.getAnimations().every((a) => (a.effect as KeyframeEffect).getComputedTiming().iterations === Infinity && (a.effect as KeyframeEffect).getComputedTiming().duration === 30000));
  expect(loop).toBe(true);
});

test("no JavaScript: the final frame shows, complete and still", async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto("http://localhost:3103/");
  expect(await page.evaluate(() => 0).catch(() => 0)).toBe(0);
  await expect(page.locator(".sq-cap4")).toHaveCSS("opacity", "1");
  await expect(page.locator(".sq-cap1")).toHaveCSS("opacity", "0");
  await expect(page.locator(".sq-panelB")).toHaveCSS("opacity", "1");
  await expect(page.locator(".sq-reason")).toBeVisible();
  await expect(page.locator(".sq-approver")).toHaveCSS("opacity", "1");
  await expect(page.locator(".mk-seq-pause")).toHaveCount(0);
  await ctx.close();
});

test("reduced motion: static final frame, nothing animates, no pause button", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto("http://localhost:3103/");
  await expect(page.locator(".mk-seq")).toHaveAttribute("data-mode", "static");
  expect(await page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName?.startsWith("sq-")).length)).toBe(0);
  await expect(page.locator(".sq-cap4")).toHaveCSS("opacity", "1");
  await expect(page.locator(".mk-seq-pause")).toHaveCount(0);
  await ctx.close();
});

test("the approve button is the product's disabled button", async ({ page }) => {
  await page.goto("/");
  const approve = page.locator(".sq-approve");
  await expect(approve).toBeDisabled();
  await expect(approve).toHaveText("Approve and post draft bill to Xero");
});

test("phone: the example stacks below the copy inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const text = (await page.locator(".mk-hero-text").boundingBox())!;
  const seq = (await seqText(page).boundingBox())!;
  expect(seq.y).toBeGreaterThanOrEqual(text.y + text.height);
});
