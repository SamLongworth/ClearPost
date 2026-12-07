import { expect, test, type Page } from "@playwright/test";
import { BENTO_KEYS, cropFacts } from "./crops";

// The features grid's checks, shared by bento.spec.ts (tile 5 off) and bento.flags.spec.ts (tile 5 on).

export const WIDTHS = [1280, 1100, 1024, 768, 640, 390, 360];
/**
 * Where a tile is text only (no crop of its fragment fits at 14 px), by window width; see BentoGrid.tsx for why.
 * `email` is whether tile 5 is on.
 */
export function textOnly(id: string, width: number, email: boolean): boolean {
  if (width < 640) return id === "search";
  if (width >= 1024 && width < 1280) return email && id === "search";
  return false;
}

export function cropTests(ids: string[], email: boolean) {
  for (const width of WIDTHS) {
    test(`features grid crops at ${width} px: whitespace cuts, no overlaps, key element 24 px clear, 14 px minimum`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      for (const id of ids) {
        const tile = `.mk-bento-tile[data-tile="${id}"]`;
        if (textOnly(id, width, email)) {
          await expect(page.locator(`${tile} .mk-bento-shot`), id).toBeHidden();
          continue;
        }
        const f = (await cropFacts(page, tile, BENTO_KEYS[id]))!;
        expect(f, id).not.toBeNull();
        expect(f.views, id).toBe(1);
        expect(f.inert, id).toBe(true);
        expect(f.hidden, id).toBe("true");
        expect(f.smallest, id).toBeGreaterThanOrEqual(14);
        expect(f.cutBottom, `${id}: cut by the bottom edge`).toEqual([]);
        expect(f.cutRight, `${id}: cut by the right edge`).toEqual([]);
        expect(f.overlaps, `${id}: overlapping text`).toEqual([]);
        expect(f.spills, `${id}: controls spilling out of their card`).toEqual([]);
        expect(f.keyInside, `${id}: key element inside`).toBe(true);
        expect(f.keyClearBottom, `${id}: key element clear of the bottom cut`).toBeGreaterThanOrEqual(24);
        expect(f.keyClearRight, `${id}: key element clear of the right cut`).toBeGreaterThanOrEqual(24);
        expect(f.toTileBottom, `${id}: the crop box reaches the tile's bottom edge`).toBeLessThanOrEqual(1);
        expect(f.sample, id).toBe("Sample data");
        expect(f.description, id).toMatch(/^Sample: /);
      }
    });
  }
}

/** Every row of the grid is filled edge to edge at each layout: no gaps. */
export async function rowsFilled(page: Page) {
  return page.evaluate(() => {
    const grid = document.querySelector(".mk-bento-grid")!.getBoundingClientRect();
    const tiles = [...document.querySelectorAll(".mk-bento-tile")].map((t) => {
      const r = t.getBoundingClientRect();
      return { id: (t as HTMLElement).dataset.tile, top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) };
    });
    const rows = new Map<number, typeof tiles>();
    for (const t of tiles) rows.set(t.top, [...(rows.get(t.top) ?? []), t]);
    return [...rows.values()].map((row) => ({
      ids: row.map((t) => t.id).join(","),
      fromLeft: Math.min(...row.map((t) => t.left)) - Math.round(grid.left),
      toRight: Math.round(grid.right) - Math.max(...row.map((t) => t.right)),
    }));
  });
}
