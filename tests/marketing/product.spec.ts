import { expect, test, type Page } from "@playwright/test";

// The product on the page (spec section 5a): one large frame under the hero, then three alternating feature cards.

async function loadAll(page: Page) {
  // The images below the fold load lazily: scroll to each, then wait for it.
  for (const img of await page.locator(".mk-product img").all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
  }
}

test("see it: one large frame right under the hero, with explicit size, honest alt text and its caption", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const sections = page.locator("main > section");
  await expect(sections.nth(0)).toHaveClass(/mk-hero/);
  // Since the redesign: hero, benefit tiles, ticker, features grid, then (until the last stage removes it) See it, then How it works.
  await expect(sections.nth(1)).toHaveClass(/mk-benefits/);
  await expect(sections.nth(2)).toHaveClass(/mk-ticker/);
  await expect(sections.nth(3)).toHaveAttribute("id", "features");
  await expect(sections.nth(4)).toHaveAttribute("id", "see-it");
  await expect(sections.nth(5)).toHaveAttribute("id", "how-it-works");

  const img = page.locator("#see-it img");
  expect(await img.getAttribute("width")).toBe("1040");
  expect(Number(await img.getAttribute("height"))).toBeGreaterThan(300);
  const alt = (await img.getAttribute("alt")) ?? "";
  expect(alt).toContain("AFM-0198");
  expect(alt).toContain("bank details differ");
  expect(alt).toContain("sample data");
  await loadAll(page);
  await expect(page.locator("#see-it figcaption")).toHaveText("An invoice with a changed bank account, held for review.");

  // Shown at its natural size, so the app's text is as big as the app draws it (never scaled down).
  const shown = await img.evaluate((el) => (el as HTMLImageElement).getBoundingClientRect().width);
  expect(shown).toBeGreaterThanOrEqual(1030);
  // The frame fills the content width (1200 since the redesign's grid).
  const frame = await page.locator("#see-it .mk-product").boundingBox();
  expect(Math.round(frame!.width)).toBe(1200);
});

test("the frame is flat: 1px #E2E5E9 border, 4px corners, no shadow, on a #EEF0F3 panel that clips", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const panel = page.locator("#see-it .mk-product");
  const frame = page.locator("#see-it .mk-product-frame");
  const p = await panel.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, overflow: s.overflow, shadow: s.boxShadow, pad: s.paddingLeft };
  });
  expect(p).toEqual({ bg: "rgb(238, 240, 243)", overflow: "hidden", shadow: "none", pad: "40px" });
  const f = await frame.evaluate((el) => {
    const s = getComputedStyle(el);
    return { border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, radius: s.borderTopLeftRadius, shadow: s.boxShadow, overflow: s.overflow };
  });
  expect(f).toEqual({ border: "1px solid rgb(226, 229, 233)", radius: "4px", shadow: "none", overflow: "hidden" });
});

test("three feature cards: headlines, alternating sides, screenshots that bleed off the panel edge", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const cards = page.locator("#feature-cards article");
  await expect(cards).toHaveCount(3);
  await expect(cards.locator("h3")).toHaveText([
    "Changed bank details are flagged before you pay.",
    "Five checks on every invoice.",
    "A named person approves, then it posts to Xero.",
  ]);
  await expect(cards.nth(0).locator("p")).toHaveText("Clearpost compares the account on each invoice with the one on file for that supplier. If they differ, the invoice is held until someone confirms by phone.");
  await expect(cards.nth(1).locator("p")).toHaveText("Duplicates, supplier match, net plus VAT equals gross, bank details, and date, VAT rate and currency. Each result is shown with the reason.");
  await expect(cards.nth(2).locator("p")).toHaveText("Approvers see the invoice and the checks. Nothing posts until they sign off, then Clearpost creates a draft bill in Xero with the PDF attached.");
  await loadAll(page);

  const sides: string[] = [];
  for (let i = 0; i < 3; i++) {
    const card = cards.nth(i);
    const text = (await card.locator(".mk-feature-text").boundingBox())!;
    const shot = (await card.locator(".mk-feature-shot").boundingBox())!;
    sides.push(text.x < shot.x ? "text-left" : "text-right");
    const textStyle = await card.locator(".mk-feature-text").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(textStyle).toBe("rgba(0, 0, 0, 0)"); // white card behind it
    expect(await card.locator(".mk-feature-shot").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(238, 240, 243)");
    expect(await card.locator("h3").evaluate((el) => getComputedStyle(el).fontSize)).toBe("32px");
    expect(await card.locator("p").evaluate((el) => getComputedStyle(el).fontSize)).toBe("18px");
    // The screenshot is wider than its panel's inner room, so it runs off the edge; and never smaller than natural.
    const frame = (await card.locator(".mk-product-frame").boundingBox())!;
    expect(frame.x + frame.width).toBeGreaterThan(shot.x + shot.width);
    const img = card.locator("img");
    const natural = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth / 2);
    expect(await img.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(natural - 2);
    expect(((await img.getAttribute("alt")) ?? "").length).toBeGreaterThan(40);
  }
  expect(sides).toEqual(["text-left", "text-right", "text-left"]);
});

test("on a phone the text comes first and the screenshot below, with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await loadAll(page);
  const cards = page.locator("#feature-cards article");
  for (let i = 0; i < 3; i++) {
    const text = (await cards.nth(i).locator(".mk-feature-text").boundingBox())!;
    const shot = (await cards.nth(i).locator(".mk-feature-shot").boundingBox())!;
    expect(text.y + text.height).toBeLessThanOrEqual(shot.y + 1);
    // Scaled to fit on a phone: nothing is cut off.
    const frame = (await cards.nth(i).locator(".mk-product-frame").boundingBox())!;
    expect(frame.x + frame.width).toBeLessThanOrEqual(shot.x + shot.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // The big frame is clipped by its panel, not squeezed: still natural size.
  const img = page.locator("#see-it img");
  expect(await img.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(1030);
});

test("no layout shift from the product images", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/");
  await loadAll(page);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.01);
});
