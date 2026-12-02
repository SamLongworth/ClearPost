// Renders the sample invoice shown in the landing page hero, with the eval generator's own layout code
// (evals/generator). Everything on it is synthetic and fictional: the supplier, the buyer, the numbers and the bank
// details (sort codes start 99-, accounts start 9). It is the invoice behind the seeded "held for bank details" row of
// the sample queue (AFM-0198, 3,600.00 net, 4,320.00 gross), so the image and the screen beside it agree.
// Run: npm run marketing:invoice   (no database needed). Writes public/marketing/invoice-sample.{avif,webp}.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createSvgCanvas, PAGE_H, PAGE_W } from "../evals/generator/canvas.ts";
import { drawInvoice, type InvoiceRender } from "../evals/generator/layout.ts";
import type { Truth } from "../evals/generator/types.ts";

const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Math.floor(Date.now() / DAY) * DAY + offsetDays * DAY).toISOString().slice(0, 10);

const line = (description: string, quantity: number, unit: number) => ({
  description,
  quantity,
  unit_amount: unit,
  vat_rate: 20,
  net: quantity * unit,
  vat: Math.round(quantity * unit * 20) / 100,
});

const truth: Truth = {
  doc_type: "invoice",
  supplier_name: "Ashgrove Facilities Management",
  supplier_address: "Unit 9, Riverside Park, Ashgrove XX4 2XX",
  invoice_number: "AFM-0198",
  invoice_date: iso(-4), // the seed dates this invoice four days before it is loaded
  due_date: iso(6),
  currency: "GBP",
  po_number: null,
  payment_terms: "Net 10 days",
  vat_number: "GB 904 5678 94",
  company_number: "09456704",
  net: 3600,
  vat: 720,
  gross: 4320,
  // The account on file for this supplier is 99-01-04 / 90010004; this invoice asks for a different one.
  bank: { sort_code: "99-01-04", account_number: "90010048" },
  lines: [line("Monthly cleaning contract", 1, 2400), line("Additional deep clean, per unit", 4, 260), line("Washroom consumables restock", 2, 80)],
};

const spec: InvoiceRender = {
  truth,
  template: "classic",
  title: "INVOICE",
  dateFmt: "d_long",
  money: { sym: "£", style: "uk", neg: "brackets" },
  billTo: ["Hartley & Webb Ltd", "Accounts Payable", "14 Station Approach", "Carrbridge XX30 4DD"],
  bankStyle: 0,
  vatColumn: true,
  extraNotes: [],
};

const OUT_DIR = resolve("public", "marketing");
mkdirSync(OUT_DIR, { recursive: true });
const { canvas, svgPages } = await createSvgCanvas();
drawInvoice(canvas, spec);
// The page is cut below the payment details (the rest of an A4 sheet is blank space and the footer); the hero lets it run off the band.
const CROP_H = 1000;
const png = await sharp(await sharp(Buffer.from(svgPages()[0]), { density: 144 }).resize(PAGE_W * 2, PAGE_H * 2).png().toBuffer())
  .extract({ left: 0, top: 0, width: PAGE_W * 2, height: CROP_H })
  .png()
  .toBuffer();
await sharp(png).avif({ quality: 60, effort: 6 }).toFile(join(OUT_DIR, "invoice-sample.avif"));
await sharp(png).webp({ quality: 82 }).toFile(join(OUT_DIR, "invoice-sample.webp"));
await sharp(png).toFile(join(resolve("test-results"), "invoice-sample-full.png")).catch(() => undefined);
console.log(`Wrote invoice-sample (${PAGE_W * 2}x${CROP_H}) for ${truth.invoice_number}`);
