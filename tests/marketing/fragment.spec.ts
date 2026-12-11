import { expect, test } from "@playwright/test";

// The product image (docs/LANDING_PAGE_SPEC.md section 6): the app's own check list for the flagged invoice, with
// fixture data, rendered live (zoom, never a bitmap), every row whole, inert, hidden from screen readers, text 16 px or
// more, no mat, no box around it, 960 px at most, no requests.

const WIDTHS = [1440, 1280, 1100, 1024, 1023, 768, 640, 600, 390, 360];

for (const width of WIDTHS) {
  test(`product image at ${width} px: the live check list, every row whole, inert, 16 px text, nothing around it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const v = await page.evaluate(() => {
      const views = [...document.querySelectorAll<HTMLElement>(".mk-sample-figure .mk-frag-view")].filter((x) => getComputedStyle(x).display !== "none");
      const view = views[0];
      const frag = view.querySelector<HTMLElement>(".mk-frag")!;
      const scale = Number(frag.dataset.scale);
      const banner = view.querySelector<HTMLElement>('section[aria-label="Checks"]')!;
      const rows = [...banner.querySelectorAll("li")].map((li) => li.getBoundingClientRect());
      const vr = view.getBoundingClientRect();
      const br = banner.getBoundingClientRect();
      let smallest = Infinity;
      const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent?.trim()) smallest = Math.min(smallest, parseFloat(getComputedStyle(n.parentElement!).fontSize) * scale);
      // Every element from the figure down to the banner: none may draw a background or a border of its own.
      const around: string[] = [];
      let el = banner.parentElement as HTMLElement | null;
      for (; el !== null && el.tagName !== "FIGURE"; el = el.parentElement as HTMLElement | null) {
        const s = getComputedStyle(el);
        if (s.backgroundColor !== "rgba(0, 0, 0, 0)") around.push(`${el.className} background ${s.backgroundColor}`);
        if (["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s[`border${side}Width` as "borderTopWidth"]) > 0)) around.push(`${el.className} border`);
      }
      const bs = getComputedStyle(banner);
      return {
        count: views.length,
        ariaHidden: view.getAttribute("aria-hidden"),
        inert: view.hasAttribute("inert"),
        scale,
        zoom: Number(getComputedStyle(frag).zoom),
        transform: getComputedStyle(frag).transform,
        smallest,
        whole: br.top >= vr.top - 0.5 && br.bottom <= vr.bottom + 0.5 && br.left >= vr.left - 0.5 && br.right <= vr.right + 0.5,
        clipped: getComputedStyle(view).overflow !== "visible" && view.scrollHeight > view.clientHeight + 1,
        border: parseFloat(bs.borderTopWidth) * scale, // as drawn: zoom scales the layout value
        around,
        text: banner.innerText,
        rows: rows.length,
        rowsWhole: rows.every((r) => r.top >= vr.top - 0.5 && r.bottom <= vr.bottom + 0.5),
        width: view.getBoundingClientRect().width,
      };
    });
    expect(v.count).toBe(1);
    expect(v.ariaHidden).toBe("true");
    expect(v.inert).toBe(true);
    expect(v.zoom).toBeCloseTo(v.scale, 3);
    expect(v.transform).toBe("none");
    expect(v.smallest).toBeGreaterThanOrEqual(16);
    expect(v.whole).toBe(true);
    expect(v.clipped).toBe(false);
    expect(v.border).toBeCloseTo(1, 1);
    expect(v.around, "no mat or box around the banner").toEqual([]);
    expect(v.rows).toBe(5);
    expect(v.rowsWhole).toBe(true);
    expect(v.width).toBeLessThanOrEqual(960);
    expect(v.text).toContain("Bank details match supplier record");
    expect(v.text).toContain("The bank details differ from the account on file");
  });
}

test("the product image says what it shows, in one line of text, and carries the Sample data label", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    const figure = page.locator(".mk-sample-figure");
    const caption = figure.locator("figcaption");
    await expect(caption).toHaveText("Sample invoice AFM-0198, held by the bank check.");
    const lines = await caption.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines).toBe(1);
    await expect(figure.locator(".mk-sample")).toHaveText("Sample data");
    const snapshot = await figure.ariaSnapshot();
    expect(snapshot).toContain("Sample invoice AFM-0198");
    expect(snapshot).not.toContain("Confirm with the supplier");
  }
});

test("the check list is the app's own component, with the bank check failed in the app's own colours", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const checks = page.locator(".mk-sample-figure .mk-frag-view.mk-at-wide section[aria-label='Checks']");
  await expect(checks.locator("h2")).toHaveText("Checks");
  await expect(checks.locator("li")).toHaveCount(5);
  const bank = checks.locator("li", { hasText: "Bank details match supplier record" });
  await expect(bank.locator("span.inline-block")).toHaveText("Failed");
  await expect(checks.locator("li span.inline-block", { hasText: "Passed" })).toHaveCount(4);
});

test("keyboard focus never enters the product image", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".mk-frag"))).toBe(false);
  }
});

test("the product image makes no requests: no app routes, no files, no API", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(requests.filter((p) => /^\/(review-queue|api\/invoices|api\/portal|print|portal|marketing\/features)/.test(p))).toEqual([]);
});

test("no layout shift from the product image", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.01);
});
