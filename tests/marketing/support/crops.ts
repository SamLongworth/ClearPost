import type { Page } from "@playwright/test";

// Shared crop checks for the product fragments in tiles (benefit tiles, features grid): everything a test needs
// to know about the fragment view showing in one tile at the current window width.

export type KeySpec = { sel: string; text?: string };

export type CropFacts = {
  views: number;
  inert: boolean;
  hidden: string | null;
  smallest: number;
  cutBottom: string[];
  cutRight: string[];
  overlaps: string[];
  /** Controls (links, buttons, inputs, chips) that spill out of the card they sit in. */
  spills: string[];
  keyInside: boolean;
  keyClearBottom: number;
  keyClearRight: number;
  toTileBottom: number;
  sample: string | null;
  description: string;
  /** For measuring: whitespace bands under the key element (from, to), in px from the view's top, with the view unclipped. */
  gaps?: string[];
};

export async function cropFacts(page: Page, tileSel: string, key: KeySpec, measure = false): Promise<CropFacts | null> {
  return page.evaluate(
    ([tileSel, sel, text, measure]) => {
      const tile = document.querySelector<HTMLElement>(tileSel)!;
      const views = [...tile.querySelectorAll<HTMLElement>(".mk-frag-view")].filter((v) => getComputedStyle(v).display !== "none");
      if (!views.length) return null;
      const view = views[0];
      if (measure) view.style.height = "auto";
      const vr = view.getBoundingClientRect();
      const tr = tile.getBoundingClientRect();
      const frag = view.querySelector<HTMLElement>(".mk-frag")!;
      const fr = frag.getBoundingClientRect();
      const scale = Number(frag.dataset.scale);
      const shown: { t: string; r: DOMRect }[] = [];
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
          if (!r.width || r.bottom <= vr.top || r.top >= vr.bottom || r.right <= vr.left || r.left >= vr.right) continue;
          shown.push({ t: t.slice(0, 20), r });
          if (r.top < vr.bottom - 0.5 && r.bottom > vr.bottom + 0.5) cutBottom.push(t.slice(0, 30));
          if (r.left < vr.right - 0.5 && r.right > vr.right + 0.5) cutRight.push(t.slice(0, 30));
          smallest = Math.min(smallest, parseFloat(getComputedStyle(n.parentElement!).fontSize) * scale);
        }
      }
      for (const el of view.querySelectorAll("a, button, input, .inline-block")) {
        const r = el.getBoundingClientRect();
        if (!r.width || r.top >= vr.bottom) continue;
        if (r.bottom > vr.bottom + 0.5) cutBottom.push(`[${el.tagName} ${el.textContent?.trim() ?? ""}]`);
        if (r.right > vr.right + 0.5) cutRight.push(`[${el.tagName} ${el.textContent?.trim() ?? ""}]`);
      }
      const spills: string[] = [];
      for (const el of view.querySelectorAll("a, button, input, .inline-block")) {
        const card = el.closest(".rounded-panel, section, nav");
        if (!card || !view.contains(card)) continue;
        const r = el.getBoundingClientRect(), c = card.getBoundingClientRect();
        if (r.right > c.right + 0.5 || r.left < c.left - 0.5) spills.push(`${el.tagName} ${el.textContent?.trim() ?? ""}`);
      }
      const overlaps: string[] = [];
      for (let i = 0; i < shown.length; i++)
        for (let j = i + 1; j < shown.length; j++) {
          const p = shown[i].r, q = shown[j].r;
          const x = Math.min(p.right, q.right) - Math.max(p.left, q.left);
          const y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (x > 1 && y > 2) overlaps.push(`${shown[i].t} / ${shown[j].t}`);
        }
      const keyEl = [...view.querySelectorAll(sel)].find((e) => !text || e.textContent?.includes(text));
      const kr = keyEl?.getBoundingClientRect();
      const bleedsRight = fr.right > vr.right + 0.5;
      let gaps: string[] | undefined;
      if (measure && kr) {
        const lines = shown.map((s) => ({ t: s.r.top - vr.top, b: s.r.bottom - vr.top }));
        for (const el of view.querySelectorAll("a, button, input, .inline-block")) {
          const r = el.getBoundingClientRect();
          lines.push({ t: r.top - vr.top, b: r.bottom - vr.top });
        }
        lines.sort((a, b) => a.t - b.t);
        const bands: { t: number; b: number }[] = [];
        for (const l of lines) {
          const last = bands[bands.length - 1];
          if (last && l.t <= last.b + 0.5) last.b = Math.max(last.b, l.b);
          else bands.push({ ...l });
        }
        const kb = kr.bottom - vr.top;
        gaps = bands
          .slice(0, -1)
          .map((b, i) => ({ from: b.b, to: bands[i + 1].t }))
          .filter((g) => g.to - g.from >= 6 && g.from >= kb + 24)
          .slice(0, 6)
          .map((g) => `${g.from.toFixed(1)}-${g.to.toFixed(1)}`);
        gaps.push(`end ${(bands[bands.length - 1]?.b ?? 0).toFixed(1)}`);
      }
      return {
        views: views.length,
        inert: view.hasAttribute("inert"),
        hidden: view.getAttribute("aria-hidden"),
        smallest,
        cutBottom,
        cutRight,
        overlaps,
        spills,
        keyInside: !!kr && kr.top >= vr.top && kr.left >= vr.left && kr.right <= vr.right && kr.bottom <= vr.bottom,
        keyClearBottom: kr ? vr.bottom - kr.bottom : -1,
        keyClearRight: bleedsRight && kr ? vr.right - kr.right : Infinity,
        toTileBottom: Math.abs(tr.bottom - 1 - vr.bottom),
        sample: tile.querySelector(".mk-sample")?.textContent ?? null,
        description: tile.querySelector(".mk-visually-hidden")?.textContent ?? "",
        gaps,
      };
    },
    [tileSel, key.sel, key.text ?? "", measure] as const,
  );
}

export const BENTO_KEYS: Record<string, KeySpec> = {
  audit: { sel: "a", text: "Print view" },
  bank: { sel: "p", text: "On hold since" },
  checks: { sel: "li", text: "Date, VAT rate and currency" },
  approvers: { sel: "p", text: "Over the usual event budget" },
  email: { sel: "dd", text: "TS-90214" },
  xero: { sel: "p", text: "Posted to Xero as a draft bill" },
  search: { sel: "input" },
};
