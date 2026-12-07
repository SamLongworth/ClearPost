import { expect, test, type Page } from "@playwright/test";

// The ticker (docs/LANDING_REDESIGN.md section 4): moves only with JavaScript and no reduced-motion preference;
// pauses on hover, on keyboard focus and with its Pause control; a still, wrapped list otherwise.

const FACTS = [
  "Two-step verification for every user",
  "Nothing posts without a named approver",
  "Append-only audit log, to the second",
  "Approval enforced in the database as well as on screen",
  "Uploaders can't approve their own invoices",
  "Five checks on every invoice",
  "Each client's data kept separate",
  "Bank details stored encrypted",
];

const playState = (page: Page) => page.locator(".mk-ticker-track").evaluate((el) => el.getAnimations()[0]?.playState ?? "none");

test("moves right to left in one line, the copy hidden from screen readers", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const ticker = page.locator(".mk-ticker");
  await expect(ticker).toHaveAttribute("data-moving", "true");
  await expect(ticker.locator("ul").first().locator("li")).toHaveText(FACTS);
  await expect(ticker.locator("ul")).toHaveCount(2);
  await expect(ticker.locator("ul").nth(1)).toHaveAttribute("aria-hidden", "true");
  expect(await playState(page)).toBe("running");
  const h = (await ticker.boundingBox())!.height;
  expect(h).toBeLessThanOrEqual(58);
  // Right to left: the track moves to negative x.
  const x1 = await page.locator(".mk-ticker-track").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
  await page.waitForTimeout(600);
  const x2 = await page.locator(".mk-ticker-track").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41);
  expect(x2).toBeLessThan(x1);
  // No flagged facts while their flags are unset.
  await expect(ticker).not.toContainText("ICO registered");
  await expect(ticker).not.toContainText("Professional indemnity insurance");
});

test("pauses while the pointer is over it, and moves again when it leaves", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.locator(".mk-ticker-window").hover();
  await expect.poll(() => playState(page)).toBe("paused");
  await page.mouse.move(5, 5);
  await expect.poll(() => playState(page)).toBe("running");
});

test("pauses while keyboard focus is inside it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.locator(".mk-ticker-pause").focus();
  await expect.poll(() => playState(page)).toBe("paused");
  await page.locator(".mk-ticker-pause").blur();
  await expect.poll(() => playState(page)).toBe("running");
});

test("the Pause control stops it until pressed again", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Pause" });
  await expect(button).toBeVisible();
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(page.locator(".mk-ticker")).toHaveAttribute("data-paused", "true");
  await page.mouse.move(5, 5);
  await page.locator(".mk-ticker-pause").blur();
  await expect.poll(() => playState(page)).toBe("paused");
  await page.getByRole("button", { name: "Play" }).click();
  await page.mouse.move(5, 5);
  await page.locator(".mk-ticker-pause").blur();
  await expect.poll(() => playState(page)).toBe("running");
});

async function wrapsWhole(page: Page) {
  const ticker = page.locator(".mk-ticker");
  await expect(ticker).toHaveAttribute("data-moving", "false");
  await expect(ticker.locator("ul")).toHaveCount(1);
  await expect(ticker.locator("li")).toHaveText(FACTS);
  await expect(ticker.locator("button")).toHaveCount(0);
  expect(await page.locator(".mk-ticker-track").evaluate((el) => el.getAnimations().length)).toBe(0);
  // Every fact is shown whole inside the strip: nothing clipped, wrapped onto more lines.
  const clipped = await page.evaluate(() => {
    const box = document.querySelector(".mk-ticker-window")!.getBoundingClientRect();
    return [...document.querySelectorAll(".mk-ticker li")]
      .filter((li) => {
        const r = li.getBoundingClientRect();
        return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5;
      })
      .map((li) => li.textContent);
  });
  expect(clipped).toEqual([]);
  const rows = await page.evaluate(() => new Set([...document.querySelectorAll(".mk-ticker li")].map((li) => Math.round(li.getBoundingClientRect().top))).size);
  return rows;
}

test("reduced motion: a still list, wrapped, every fact whole, no control", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const rows = await wrapsWhole(page);
    expect(rows).toBeGreaterThan(1);
  }
});

test("without JavaScript: the same still, wrapped list", async ({ browser }) => {
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height: 900 } });
    const page = await context.newPage();
    await page.goto("/");
    const rows = await wrapsWhole(page);
    expect(rows).toBeGreaterThan(1);
    await context.close();
  }
});
