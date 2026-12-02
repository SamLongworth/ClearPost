import { expect, test } from "@playwright/test";

const tile = (page: import("@playwright/test").Page, name: string) => page.locator(".mk-tile", { hasText: name });
const dialog = (page: import("@playwright/test").Page) => page.getByRole("dialog");

test("tiles scale and change border on hover", async ({ page }) => {
  await page.goto("/");
  const t = tile(page, "Duplicates");
  await t.scrollIntoViewIfNeeded();
  await t.hover();
  await expect.poll(() => t.evaluate((el) => getComputedStyle(el).transform)).toBe("matrix(1.03, 0, 0, 1.03, 0, 0)");
  expect(await t.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(35, 64, 122)");
});

test("opens, cycles, closes with Escape and returns focus to the tile", async ({ page }) => {
  await page.goto("/");
  await tile(page, "Supplier match").click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Supplier match" })).toBeVisible();
  await expect(page).toHaveURL(/#check-supplier-match$/);
  await dialog(page).getByRole("button", { name: "Next" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Totals" })).toBeVisible();
  await expect(page).toHaveURL(/#check-totals$/);
  await dialog(page).getByRole("button", { name: "Previous" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Supplier match" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(tile(page, "Supplier match")).toBeFocused();
  await expect(page).not.toHaveURL(/#check-/);
});

test("a hash deep link opens the panel, and Back closes it", async ({ page }) => {
  await page.goto("/#check-bank-details");
  await expect(dialog(page).getByRole("heading", { name: "Bank details" })).toBeVisible();
  await page.goto("/");
  await tile(page, "Totals").click();
  await expect(dialog(page)).toBeVisible();
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
});

test("clicking the backdrop closes the panel", async ({ page }) => {
  await page.goto("/");
  await tile(page, "Sense check").click();
  await expect(dialog(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toHaveCount(0);
});

test("reduced motion removes the hover movement", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto("http://localhost:3103/");
  const t = tile(page, "Duplicates");
  await t.scrollIntoViewIfNeeded();
  await t.hover();
  expect(await t.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  expect(await t.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(35, 64, 122)");
  await context.close();
});

test("phone: panel is a full-screen sheet", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } });
  const page = await context.newPage();
  await page.goto("http://localhost:3103/#check-duplicates");
  const d = dialog(page);
  await expect(d).toBeVisible();
  const box = await d.boundingBox();
  expect(box?.width).toBe(390);
  expect(box?.height).toBe(800);
  await d.getByRole("button", { name: "Close" }).first().click();
  await expect(d).toHaveCount(0);
  await context.close();
});
