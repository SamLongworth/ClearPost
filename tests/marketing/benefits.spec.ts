import { expect, test, type Page } from "@playwright/test";

// Benefit tiles (docs/LANDING_REDESIGN.md section 2 and 3): three tiles, each with the app's own component in a
// fixed crop box that bleeds off the tile's bottom edge; cut only through whitespace, the key element 24 px clear
// of every cut edge, nothing under 14 px.

const TILES = [
  { id: "bank", title: "Catch wrong bank details before you pay", key: { sel: "p", text: "verified by phone" } },
  { id: "record", title: "A complete record in one click", key: { sel: "a", text: "Print view" } },
  { id: "xero", title: "From upload to Xero, end to end", key: { sel: "p", text: "Posted to Xero as a draft bill" } },
];

async function tileFacts(page: Page, id: string, key: { sel: string; text: string }) {
  return page.evaluate(
    ([id, sel, text]) => {
      const tile = document.querySelector<HTMLElement>(`.mk-benefit[data-tile="${id}"]`)!;
      const views = [...tile.querySelectorAll<HTMLElement>(".mk-frag-view")].filter((v) => getComputedStyle(v).display !== "none");
      const view = views[0];
      const vr = view.getBoundingClientRect();
      const tr = tile.getBoundingClientRect();
      const frag = view.querySelector<HTMLElement>(".mk-frag")!;
      const fr = frag.getBoundingClientRect();
      const scale = Number(frag.dataset.scale);
      const cutBottom: string[] = [];
      const cutRight: string[] = [];
      let smallest = Infinity;
      const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n.textContent?.trim();
        if (!t) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          if (r.bottom <= vr.top || r.top >= vr.bottom || r.right <= vr.left || r.left >= vr.right) continue;
          if (r.top < vr.bottom - 0.5 && r.bottom > vr.bottom + 0.5) cutBottom.push(t.slice(0, 30));
          if (r.left < vr.right - 0.5 && r.right > vr.right + 0.5) cutRight.push(t.slice(0, 30));
          smallest = Math.min(smallest, parseFloat(getComputedStyle(n.parentElement!).fontSize) * scale);
        }
      }
      // Buttons and chips must not be cut either.
      for (const el of view.querySelectorAll("a, button, .inline-block")) {
        const r = el.getBoundingClientRect();
        if (r.top < vr.bottom && r.bottom > vr.bottom + 0.5 && r.top < vr.bottom - 0.5) cutBottom.push(`[${el.textContent?.trim()}]`);
        if (r.left < vr.right && r.right > vr.right + 0.5 && r.top < vr.bottom) cutRight.push(`[${el.textContent?.trim()}]`);
      }
      // No two pieces of text overlap, measured on the rendered text itself (text too wide for its box spills out of it).
      const shown: { t: string; r: DOMRect }[] = [];
      const tw = document.createTreeWalker(view, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const t = n.textContent?.trim();
        if (!t) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) if (r.width && r.top < vr.bottom && r.bottom > vr.top) shown.push({ t: t.slice(0, 20), r });
      }
      const overlaps: string[] = [];
      for (let i = 0; i < shown.length; i++)
        for (let j = i + 1; j < shown.length; j++) {
          const p = shown[i].r, q = shown[j].r;
          const x = Math.min(p.right, q.right) - Math.max(p.left, q.left);
          const y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (x > 1 && y > 2) overlaps.push(`${shown[i].t} / ${shown[j].t}`);
        }
      const keyEl = [...view.querySelectorAll(sel)].find((e) => e.textContent?.includes(text))!;
      const kr = keyEl.getBoundingClientRect();
      const bleedsRight = fr.right > vr.right + 0.5;
      return {
        overlaps,
        views: views.length,
        inert: view.hasAttribute("inert"),
        hidden: view.getAttribute("aria-hidden"),
        smallest,
        cutBottom,
        cutRight,
        keyInside: kr.top >= vr.top && kr.left >= vr.left && kr.right <= vr.right && kr.bottom <= vr.bottom,
        keyClearBottom: vr.bottom - kr.bottom,
        keyClearRight: bleedsRight ? vr.right - kr.right : Infinity,
        // The crop box runs to the tile's bottom edge (inside its 1px border): the fragment bleeds off it.
        toTileBottom: Math.abs(tr.bottom - 1 - vr.bottom),
        sample: tile.querySelector(".mk-sample")?.textContent ?? null,
        description: tile.querySelector(".mk-visually-hidden")?.textContent ?? "",
      };
    },
    [id, key.sel, key.text] as const,
  );
}

test("three tiles, in order, with their headlines and lines; tile 3 says upload while live intake is off", async ({ page }) => {
  await page.goto("/");
  const tiles = page.locator(".mk-benefit");
  await expect(tiles).toHaveCount(3);
  await expect(page.locator(".mk-benefit-title")).toHaveText(TILES.map((t) => t.title));
  await expect(page.locator(".mk-benefit[data-tile='xero'] .mk-benefit-line")).toContainText("Upload a PDF or photo.");
  // Straight after the hero.
  expect(await page.locator("main > section").nth(1).getAttribute("class")).toContain("mk-benefits");
});

for (const width of [1280, 1100, 1024, 768, 640, 390, 360]) {
  test(`tile crops at ${width} px: whitespace cuts, key element 24 px clear, 14 px minimum`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    for (const t of TILES) {
      if (t.id === "record" && width < 640) {
        // Text only on a phone: the trail is too narrow there (see BenefitTiles.tsx).
        await expect(page.locator(".mk-benefit[data-tile='record'] .mk-benefit-shot")).toBeHidden();
        continue;
      }
      const f = await tileFacts(page, t.id, t.key);
      expect(f.views, t.id).toBe(1);
      expect(f.inert, t.id).toBe(true);
      expect(f.hidden, t.id).toBe("true");
      expect(f.smallest, t.id).toBeGreaterThanOrEqual(14);
      expect(f.cutBottom, `${t.id}: cut by the bottom edge`).toEqual([]);
      expect(f.cutRight, `${t.id}: cut by the right edge`).toEqual([]);
      expect(f.overlaps, `${t.id}: overlapping text`).toEqual([]);
      expect(f.keyInside, `${t.id}: key element inside`).toBe(true);
      expect(f.keyClearBottom, `${t.id}: key element clear of the bottom cut`).toBeGreaterThanOrEqual(24);
      expect(f.keyClearRight, `${t.id}: key element clear of the right cut`).toBeGreaterThanOrEqual(24);
      expect(f.toTileBottom, `${t.id}: the crop box reaches the tile's bottom edge`).toBeLessThanOrEqual(1);
      expect(f.sample, t.id).toBe("Sample data");
      expect(f.description, t.id).toMatch(/^Sample: /);
    }
  });
}

test("layout: three across from 1280 px; one per row with the fragment beside the text from 1024; under it below", async ({ page }) => {
  const at = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    return page.evaluate(() =>
      [...document.querySelectorAll(".mk-benefit")].map((t) => {
        const r = t.getBoundingClientRect();
        const text = t.querySelector(".mk-benefit-text")!.getBoundingClientRect();
        const shot = t.querySelector(".mk-benefit-shot")!.getBoundingClientRect();
        const hidden = shot.width === 0; // the record tile is text only on a phone
        return { top: Math.round(r.top), width: Math.round(r.width), beside: hidden || shot.left >= text.right - 1, below: hidden || shot.top >= text.bottom - 1 };
      }),
    );
  };
  const wide = await at(1280);
  expect(new Set(wide.map((t) => t.top)).size).toBe(1);
  expect(new Set(wide.map((t) => t.width)).size).toBe(1);
  expect(wide.every((t) => t.below)).toBe(true);
  const desktop = await at(1100);
  expect(new Set(desktop.map((t) => t.top)).size).toBe(3);
  expect(desktop.every((t) => t.beside)).toBe(true);
  for (const w of [768, 390]) {
    const small = await at(w);
    expect(new Set(small.map((t) => t.top)).size).toBe(3);
    expect(small.every((t) => t.below)).toBe(true);
  }
});

test("hover darkens the tile's border and changes nothing else", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const tile = page.locator(".mk-benefit").first();
  const style = () => tile.evaluate((el) => { const s = getComputedStyle(el); return { border: s.borderTopColor, bg: s.backgroundColor, shadow: s.boxShadow, transform: s.transform }; });
  const before = await style();
  await tile.hover();
  await page.waitForTimeout(200);
  const after = await style();
  expect(before.border).toBe("rgb(226, 229, 233)");
  expect(after.border).toBe("rgb(203, 209, 216)");
  expect({ ...after, border: "" }).toEqual({ ...before, border: "" });
});
