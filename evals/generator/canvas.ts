// A tiny drawing surface with two backends: a real PDF (pdf-lib) and SVG (rasterised by sharp
// for the "scan" cases). Coordinates are points on A4, with y measured down from the top.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage } from "pdf-lib";

export const PAGE_W = 595;
export const PAGE_H = 842;

export type TextOpts = { size?: number; bold?: boolean; mono?: boolean; align?: "left" | "right" | "center"; color?: string };
export type RectOpts = { fill?: string; stroke?: string; lw?: number };

export interface Canvas {
  newPage(): void;
  text(x: number, y: number, s: string, o?: TextOpts): void;
  measure(s: string, o?: TextOpts): number;
  line(x1: number, y1: number, x2: number, y2: number, lw?: number, color?: string): void;
  rect(x: number, y: number, w: number, h: number, o?: RectOpts): void;
}

type Fonts = { sans: PDFFont; bold: PDFFont; mono: PDFFont; monoBold: PDFFont };

async function loadFonts(doc: PDFDocument): Promise<Fonts> {
  return {
    sans: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier),
    monoBold: await doc.embedFont(StandardFonts.CourierBold),
  };
}

function pickFont(f: Fonts, o?: TextOpts): PDFFont {
  if (o?.mono) return o.bold ? f.monoBold : f.mono;
  return o?.bold ? f.bold : f.sans;
}

function hex(c: string) {
  const n = parseInt(c.replace("#", ""), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function alignedX(x: number, w: number, align: TextOpts["align"]) {
  return align === "right" ? x - w : align === "center" ? x - w / 2 : x;
}

export async function createPdfCanvas() {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  doc.setProducer("synthetic-eval-generator");
  doc.setCreator("synthetic-eval-generator");
  const fonts = await loadFonts(doc);
  let page: PDFPage | null = null;
  const cur = () => {
    if (!page) throw new Error("no page");
    return page;
  };
  const canvas: Canvas = {
    newPage() {
      page = doc.addPage([PAGE_W, PAGE_H]);
    },
    measure: (s, o) => pickFont(fonts, o).widthOfTextAtSize(s, o?.size ?? 10),
    text(x, y, s, o) {
      const font = pickFont(fonts, o);
      const size = o?.size ?? 10;
      const w = font.widthOfTextAtSize(s, size);
      cur().drawText(s, { x: alignedX(x, w, o?.align), y: PAGE_H - y, size, font, color: hex(o?.color ?? "#111111") });
    },
    line(x1, y1, x2, y2, lw = 0.6, color = "#333333") {
      cur().drawLine({ start: { x: x1, y: PAGE_H - y1 }, end: { x: x2, y: PAGE_H - y2 }, thickness: lw, color: hex(color) });
    },
    rect(x, y, w, h, o) {
      cur().drawRectangle({
        x,
        y: PAGE_H - y - h,
        width: w,
        height: h,
        color: o?.fill ? hex(o.fill) : undefined,
        borderColor: o?.stroke ? hex(o.stroke) : undefined,
        borderWidth: o?.stroke ? (o.lw ?? 0.6) : 0,
      });
    },
  };
  return { canvas, doc };
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function createSvgCanvas() {
  const metricsDoc = await PDFDocument.create();
  const fonts = await loadFonts(metricsDoc);
  const pages: string[][] = [];
  const cur = () => {
    const p = pages[pages.length - 1];
    if (!p) throw new Error("no page");
    return p;
  };
  const canvas: Canvas = {
    newPage() {
      pages.push([]);
    },
    measure: (s, o) => pickFont(fonts, o).widthOfTextAtSize(s, o?.size ?? 10),
    text(x, y, s, o) {
      const anchor = o?.align === "right" ? "end" : o?.align === "center" ? "middle" : "start";
      const family = o?.mono ? "Courier New, Courier, monospace" : "Helvetica, Arial, sans-serif";
      cur().push(
        `<text x="${x}" y="${y}" font-family="${family}" font-size="${o?.size ?? 10}" font-weight="${o?.bold ? 700 : 400}" fill="${o?.color ?? "#111111"}" text-anchor="${anchor}" xml:space="preserve">${esc(s)}</text>`,
      );
    },
    line(x1, y1, x2, y2, lw = 0.6, color = "#333333") {
      cur().push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${lw}"/>`);
    },
    rect(x, y, w, h, o) {
      cur().push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${o?.fill ?? "none"}" stroke="${o?.stroke ?? "none"}" stroke-width="${o?.lw ?? 0.6}"/>`,
      );
    },
  };
  const svgPages = () =>
    pages.map(
      (els) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}" viewBox="0 0 ${PAGE_W} ${PAGE_H}"><rect width="${PAGE_W}" height="${PAGE_H}" fill="#ffffff"/>${els.join("")}</svg>`,
    );
  return { canvas, svgPages };
}
