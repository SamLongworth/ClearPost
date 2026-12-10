import type { Page } from "@playwright/test";

/** Elements breaking the hard design rules: shadows, gradients, or corners rounder than 4px (images aside). */
export async function designOffenders(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      if (el.closest("nextjs-portal")) continue; // the development-only Next.js badge
      const s = getComputedStyle(el);
      if (s.boxShadow !== "none") bad.push(`shadow on ${el.tagName}`);
      if (s.backgroundImage.includes("gradient")) bad.push(`gradient on ${el.tagName}`);
      if (parseFloat(s.borderTopLeftRadius) > 4 && el.tagName !== "IMG") bad.push(`radius ${s.borderTopLeftRadius} on ${el.tagName}`);
    }
    return bad;
  });
}

/**
 * Text that fails 4.5:1 against the nearest opaque background, for the elements matching `selector`.
 * Each entry names the text and the ratio, so a failure says exactly what to fix.
 */
export async function contrastProblems(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const background = (el: Element | null): number[] => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c.length >= 3 && (c.length < 4 || c[3] > 0.99)) return c.slice(0, 3);
      }
      return [255, 255, 255];
    };
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const text = (el as HTMLElement).innerText?.trim();
      if (!text) continue;
      const fg = rgb(getComputedStyle(el).color).slice(0, 3);
      const [a, b] = [lum(fg), lum(background(el))].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) out.push(`"${text.slice(0, 30)}" ${ratio.toFixed(2)}:1`);
    }
    return out;
  }, selector);
}

/** True when the page does not scroll sideways at the current width. */
export async function noSideways(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
}
