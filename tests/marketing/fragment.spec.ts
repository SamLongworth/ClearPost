import { expect, test, type Page } from "@playwright/test";

// Product fragments (docs/LANDING_REDESIGN.md section 3): the app's own components with fixture data, inert,
// hidden from screen readers, never smaller than 14 px, cropped only through whitespace, no requests.

const WIDTHS = [1440, 1280, 1100, 1024, 1023, 768, 640, 600, 390, 360];

/** The hero fragment view showing at this width, and facts about what it shows. */
async function heroView(page: Page) {
  return page.evaluate(() => {
    const views = [...document.querySelectorAll<HTMLElement>(".mk-hero .mk-frag-view")].filter((v) => getComputedStyle(v).display !== "none");
    const view = views[0];
    const vr = view.getBoundingClientRect();
    const frag = view.querySelector<HTMLElement>(".mk-frag")!;
    const scale = Number(frag.dataset.scale);
    const cutBottom: string[] = [];
    const cutRight: string[] = [];
    let smallest = Infinity;
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.trim();
      if (!text) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        if (r.bottom <= vr.top || r.top >= vr.bottom || r.right <= vr.left || r.left >= vr.right) continue; // not shown
        if (r.top < vr.bottom - 0.5 && r.bottom > vr.bottom + 0.5) cutBottom.push(text.slice(0, 40));
        if (r.left < vr.right - 0.5 && r.right > vr.right + 0.5) cutRight.push(text.slice(0, 40));
        smallest = Math.min(smallest, parseFloat(getComputedStyle(n.parentElement!).fontSize) * scale);
      }
    }
    const inside = (el: Element | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.top >= vr.top && r.bottom <= vr.bottom && r.left >= vr.left && r.right <= vr.right;
    };
    const failed = [...view.querySelectorAll('section[aria-label="Checks"] li')].find((li) => li.textContent?.includes("Bank details match supplier record"));
    const reason = failed?.querySelector(":scope > span")?.getBoundingClientRect();
    const fieldRows = [...view.querySelectorAll('section[aria-label="Extracted fields"] dl > div')].map((d) => d.getBoundingClientRect().bottom - vr.top);
    return {
      count: views.length,
      ariaHidden: view.getAttribute("aria-hidden"),
      inert: view.hasAttribute("inert"),
      scale,
      zoom: getComputedStyle(frag).zoom,
      transform: getComputedStyle(frag).transform,
      cutBottom,
      cutRight,
      smallest,
      bannerShown: inside(view.querySelector('[role="alert"]')),
      failedChipShown: inside(failed?.querySelector("span.inline-block") ?? null),
      // The failed check's description repeats the banner's sentence: the crop ends above it.
      reasonHidden: !!reason && reason.top >= vr.bottom - 1,
      fieldCutOffBoundary: fieldRows.length ? Math.min(...fieldRows.map((b) => Math.abs(b - vr.height))) : 0,
      documentShown: !!view.querySelector(".mk-doc") && view.querySelector(".mk-doc")!.getBoundingClientRect().left < vr.right,
    };
  });
}

for (const width of WIDTHS) {
  test(`hero visual at ${width} px: one view, inert, readable, cut only through whitespace`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const v = await heroView(page);
    expect(v.count).toBe(1);
    expect(v.ariaHidden).toBe("true");
    expect(v.inert).toBe(true);
    // Magnified with zoom (re-laid-out live text, sharp at any density), never a bitmap transform.
    expect(Number(v.zoom)).toBeCloseTo(v.scale, 3);
    expect(v.transform).toBe("none");
    expect(v.smallest).toBeGreaterThanOrEqual(14);
    expect(v.cutBottom, "text lines cut by the bottom edge").toEqual([]);
    expect(v.cutRight, "text cut by the right edge").toEqual([]);
    expect(v.bannerShown, "the bank-details banner is shown whole").toBe(true);
    expect(v.failedChipShown, "the Failed chip is shown whole").toBe(true);
    expect(v.reasonHidden, "the banner's sentence is not shown twice").toBe(true);
    // Where the fields card shows, the panel edge cuts it on a row boundary.
    expect(v.fieldCutOffBoundary).toBeLessThanOrEqual(2);
    // From 1024 px the document is beside the checks, as in the app.
    expect(v.documentShown).toBe(width >= 1024);
  });
}

test("the hero visual says what it shows, in text, and carries the Sample data label", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const figure = page.locator(".mk-hero-visual");
  await expect(figure.locator("figcaption")).toHaveText(
    "Sample invoice AFM-0198 from Ashgrove Facilities Management, held because the bank details on it differ from the account on file.",
  );
  await expect(figure.locator(".mk-sample")).toHaveText("Sample data");
  await expect(figure.locator(".mk-sample")).toBeVisible();
  // Screen readers get the caption, not the app's markup.
  const snapshot = await figure.ariaSnapshot();
  expect(snapshot).not.toContain("Extracted fields");
  expect(snapshot).toContain("Sample invoice AFM-0198");
});

test("fragments are the app's components, untouched by the marketing styles", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const h2 = page.locator(".mk-hero .mk-frag-view.mk-at-wide section[aria-label='Checks'] h2");
  await expect(h2).toHaveText("Checks");
  const style = await h2.evaluate((el) => {
    const s = getComputedStyle(el);
    return { weight: s.fontWeight, spacing: s.letterSpacing, classes: el.className };
  });
  expect(style.weight).toBe("600"); // the app's font-semibold
  expect(style.spacing).toBe("normal"); // not the marketing headings' -0.02em
  expect(style.classes).toContain("text-[13px]");
  // The app's own black header band and status chip.
  const band = page.locator(".mk-hero .mk-frag-view.mk-at-wide nav[aria-label='Invoice']");
  expect(await band.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(20, 24, 31)");
  // Links inside are plain anchors that cannot be reached.
  expect(await page.locator(".mk-frag a").evaluateAll((els) => els.every((e) => e.closest("[inert]") !== null))).toBe(true);
});

test("keyboard focus never enters a fragment", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".mk-frag"))).toBe(false);
  }
});

test("fragments make no requests: no app routes, no files, no API", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForLoadState("networkidle");
  expect(requests.filter((p) => /^\/(review-queue|api\/invoices|api\/portal|print|portal)/.test(p))).toEqual([]);
});

test("no layout shift from the hero visual", async ({ page }) => {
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

test("at 1280 x 720 the top of the visual's black band is on the first screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const band = page.locator(".mk-hero .mk-frag-view.mk-at-wide nav[aria-label='Invoice']");
  const box = (await band.boundingBox())!;
  expect(box.y).toBeLessThan(720 - 40); // the band's top, with some of it showing
  // About 40 px between the buttons and the visual's panel.
  const actions = (await page.locator(".mk-hero-actions").boundingBox())!;
  const panel = (await page.locator(".mk-hero-panel").boundingBox())!;
  expect(Math.round(panel.y - (actions.y + actions.height))).toBe(40);
});
