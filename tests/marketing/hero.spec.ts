import { expect, test } from "@playwright/test";

test("hero is an ink blue band with the specified type and buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const hero = page.locator("section.mk-hero");
  expect(await hero.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(35, 64, 122)");
  expect(await hero.locator("h1").evaluate((el) => getComputedStyle(el).fontSize)).toBe("64px");
  expect(await hero.locator(".mk-hero-lead").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(201, 211, 232)");
  const button = hero.getByRole("link", { name: "Request a walkthrough" });
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await button.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(35, 64, 122)");
  // How it works is off-white, so two blue bands never touch.
  expect(await page.locator("#how-it-works").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(246, 247, 248)");
});

test("hero images have explicit dimensions and honest alt text, and the visual runs past the band", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const imgs = page.locator(".mk-hero-visual img");
  await expect(imgs).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const img = imgs.nth(i);
    expect(await img.getAttribute("width")).toBeTruthy();
    expect(await img.getAttribute("height")).toBeTruthy();
    expect((await img.getAttribute("alt")) ?? "").toMatch(/sample|synthetic/i);
  }
  await expect(page.locator(".mk-sample-tag")).toHaveText("Sample data");
  const band = await page.locator("#how-it-works").boundingBox(); // the off-white section starts where the blue ends
  const visual = await page.locator(".mk-hero-visual").boundingBox();
  expect(visual!.y + visual!.height).toBeGreaterThan(band!.y + 100);
  // Nothing moves when the images arrive: the visual's box is fixed by its aspect ratio before they load.
  const shift = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let total = 0;
        new PerformanceObserver((list) => {
          for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) total += e.value;
        }).observe({ type: "layout-shift", buffered: true });
        setTimeout(() => resolve(total), 500);
      }),
  );
  expect(shift).toBeLessThan(0.01);
});

test("phone: the visual stacks inside the viewport width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(w).toBe(390);
  const [a, b] = await page.locator(".mk-hero-visual img").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  expect(b).toBeGreaterThan(a);
});
