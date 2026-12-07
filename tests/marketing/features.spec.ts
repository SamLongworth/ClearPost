import { expect, test, type Page } from "@playwright/test";

// The features section (docs/LANDING_PAGE_SPEC.md section 6): four tiles with animated illustrations, the list,
// one control for every animation on the page, and a static finished state for reduced motion and no JavaScript.

const TILES = [
  { id: "bank", title: "Changed bank details, held", line: "Not approved until someone confirms them with the supplier." },
  { id: "audit", title: "A printable record of every invoice", line: "Who did what and when, to print or download." },
  { id: "steps", title: "Approved by a named person, then posted", line: "A draft bill in Xero with the PDF attached." },
  { id: "search", title: "Find any invoice by supplier or number", line: "Any status, any date." },
];

const tile = (page: Page, id: string) => page.locator(`.mk-feature-tile[data-tile="${id}"]`);

/** Moves every animation in a tile to `t` ms into its loop and holds it there. */
async function frame(page: Page, id: string, at: (loop: number) => number) {
  const t = at(Number(await tile(page, id).getAttribute("data-loop")));
  await tile(page, id).evaluate((el, time) => {
    for (const a of el.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = time;
    }
  }, t);
}

/** Text shown in a tile's illustration right now: size, overlaps and anything outside its card's padding. */
async function shownText(page: Page, id: string) {
  return tile(page, id).evaluate((el) => {
    const ill = el.querySelector(".mk-ill")!;
    const box = ill.getBoundingClientRect();
    // The card's content box: text must stay clear of its padding, not only inside its border.
    const card = ill.querySelector(".mk-ill-card")!;
    const cs = getComputedStyle(card);
    const cr = card.getBoundingClientRect();
    const px = (p: string) => parseFloat(cs.getPropertyValue(p));
    const inner = {
      left: cr.left + px("border-left-width") + px("padding-left"),
      right: cr.right - px("border-right-width") - px("padding-right"),
      top: cr.top + px("border-top-width") + px("padding-top"),
      bottom: cr.bottom - px("border-bottom-width") - px("padding-bottom"),
    };
    const tileBox = el.getBoundingClientRect();
    const opacity = (n: Element | null) => {
      let o = 1;
      for (let e = n; e && e !== el; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o;
    };
    const shown: { t: string; r: DOMRect; size: number }[] = [];
    const walker = document.createTreeWalker(ill, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent?.trim();
      if (!t || opacity(n.parentElement) < 0.05) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width) shown.push({ t, r, size: parseFloat(getComputedStyle(n.parentElement!).fontSize) });
    }
    const overlaps: string[] = [];
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i].r, b = shown[j].r;
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) overlaps.push(`${shown[i].t} / ${shown[j].t}`);
      }
    const outside = shown.filter(({ r }) => r.left < inner.left - 0.5 || r.right > inner.right + 0.5 || r.top < inner.top - 0.5 || r.bottom > inner.bottom + 0.5).map((s) => s.t);
    return {
      count: shown.length,
      smallest: Math.min(...shown.map((s) => s.size)),
      overlaps,
      outside,
      illHeight: Math.round(box.height),
      tileBox: [Math.round(tileBox.x), Math.round(tileBox.y), Math.round(tileBox.width), Math.round(tileBox.height)].join(","),
    };
  });
}

const FRAMES: [string, (L: number) => number][] = [
  ["start", () => 900],
  ["middle", (L) => L * 0.3],
  ["end", (L) => L * 0.58],
];

test("four tiles, the list, the illustrations hidden from screen readers", async ({ page }) => {
  await page.goto("/");
  const s = page.locator("#features");
  await expect(s.locator("#features-title")).toHaveText("Everything between the inbox and Xero.");
  await expect(s.locator(".mk-feature-title")).toHaveText(TILES.map((t) => t.title));
  await expect(s.locator(".mk-feature-line")).toHaveText(TILES.map((t) => t.line));
  for (const t of TILES) {
    await expect(tile(page, t.id).locator(".mk-ill")).toHaveAttribute("aria-hidden", "true");
  }
  await expect(s.locator(".mk-feature-list li")).toHaveText([
    "Five checks on every invoice",
    "Search every invoice by supplier or number",
    "Upload PDFs and photos (PNG or JPEG)",
    "Two-step verification for every user",
    "Uploaders can't approve their own invoices",
    "Duplicate detection",
  ]);
  // No app components or crops of the app in this section.
  await expect(s.locator(".mk-frag")).toHaveCount(0);
});

for (const width of [1280, 1024, 768, 390, 360]) {
  test(`illustrations at ${width} px: 14 px minimum, nothing overlapping or outside, at the start, middle and end`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole("button", { name: "Pause animations" }).click();
    for (const t of TILES) {
      const boxes = new Set<string>();
      for (const [name, at] of FRAMES) {
        await frame(page, t.id, at);
        const f = await shownText(page, t.id);
        expect(f.count, `${t.id} ${name}: something is shown`).toBeGreaterThan(0);
        expect(f.smallest, `${t.id} ${name}`).toBeGreaterThanOrEqual(14);
        expect(f.overlaps, `${t.id} ${name}: overlapping text`).toEqual([]);
        expect(f.outside, `${t.id} ${name}: text outside the illustration`).toEqual([]);
        boxes.add(`${f.tileBox}|${f.illHeight}`);
      }
      // The tile and its illustration keep one size through the loop.
      expect(boxes.size, `${t.id}: size changes between frames`).toBe(1);
    }
  });
}

test("no layout shift while the illustrations play", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/");
  await page.locator("#features").scrollIntoViewIfNeeded();
  await page.waitForTimeout(4000);
  await page.locator(".mk-feature-tile").nth(2).scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.01);
});

const states = (page: Page, id: string) => tile(page, id).evaluate((el) => [...new Set(el.getAnimations({ subtree: true }).map((a) => a.playState))]);

test("a tile plays only while at least half of it is in view", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.waitForTimeout(300);
  expect(await states(page, "bank")).toEqual(["paused"]);
  await tile(page, "bank").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect.poll(() => states(page, "bank")).toEqual(["running"]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => states(page, "bank")).toEqual(["paused"]);
});

test("the tiles never move in step: each starts at its own point in its loop", async ({ page }) => {
  await page.goto("/");
  const offsets = await page.locator(".mk-feature-tile").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.offset));
  expect(new Set(offsets).size).toBe(4);
});

test("one control pauses and plays every animation, the ticker included", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: /animations/ })).toHaveCount(1);
  await tile(page, "audit").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect.poll(() => states(page, "audit")).toEqual(["running"]);
  const control = page.getByRole("button", { name: "Pause animations" });
  expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await control.click();
  await expect(page.getByRole("button", { name: "Play animations" })).toBeVisible();
  await expect.poll(() => states(page, "audit")).toEqual(["paused"]);
  await expect(page.locator(".mk-ticker")).toHaveAttribute("data-paused", "true");
  expect(await page.locator(".mk-ticker-track").evaluate((el) => el.getAnimations()[0]?.playState)).toBe("paused");
  await page.getByRole("button", { name: "Play animations" }).click();
  // Clicking scrolls the control into view; bring the tile back so it is more than half visible again.
  await tile(page, "audit").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect.poll(() => states(page, "audit")).toEqual(["running"]);
  await expect(page.locator(".mk-ticker")).toHaveAttribute("data-paused", "false");
});

async function finishedState(page: Page) {
  await expect(page.getByRole("button", { name: /animations/ })).toHaveCount(0);
  expect(await page.locator("#features").evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  const seen = (sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).opacity)));
  expect(await seen("[data-tile='bank'] .mk-ill-chip")).toEqual([1]);
  expect(await seen("[data-tile='bank'] .mk-ill-diff")).toEqual([1, 1, 1, 1, 1]);
  expect(await seen("[data-tile='audit'] .mk-ill-audit-row")).toEqual([1, 1, 1, 1]);
  expect(await seen("[data-tile='audit'] .mk-ill-file")).toEqual([1]);
  // Named as the real export names it: clearpost-audit-<number>-<YYYY-MM-DD>.csv.
  await expect(page.locator("[data-tile='audit'] .mk-ill-file")).toHaveText(/^clearpost-audit-AFM-0198-\d{4}-\d{2}-\d{2}\.csv\s*$/);
  expect(await seen("[data-tile='audit'] .mk-ill-pointer")).toEqual([0, 0]);
  expect(await seen("[data-tile='steps'] .mk-ill-node-tick")).toEqual([1, 1, 1, 1]);
  expect(await seen("[data-tile='search'] .mk-ill-char")).toEqual(Array(8).fill(1));
  expect(await seen("[data-tile='search'] .mk-ill-result")).toEqual([1, 1, 1]);
  await expect(page.locator("[data-tile='search'] .mk-ill-field")).toHaveText("Ashgrove");
}

test("reduced motion: every tile shows its finished state, still, with no control", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await finishedState(page);
});

test("without JavaScript: the same finished state, with no control", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/");
  await finishedState(page);
  await context.close();
});
