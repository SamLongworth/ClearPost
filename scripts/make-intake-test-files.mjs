// Makes the synthetic PDFs for the stage C email intake test (docs/deployment-checklist.md, Part 7.5):
//
//   node scripts/make-intake-test-files.mjs
//
// Writes test-files/stage-c-intake/. Every company, number and address is invented; there are no bank details.
// Each run makes NEW invoice numbers and amounts, so the files are never duplicates of an earlier run's.
import { mkdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { randomInt } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";

const OUT = join("test-files", "stage-c-intake");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "04-eleven-invoices"), { recursive: true });

async function pdf(lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  lines.forEach((l, i) => {
    const isHead = typeof l === "object";
    page.drawText(isHead ? l.text : l, { x: 56, y: 780 - i * 20, size: isHead ? 16 : 11, font: isHead ? bold : font });
  });
  return doc.save();
}

const f2 = (n) => n.toFixed(2);
const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const due = new Date(today.getTime() + 30 * 86_400_000);

async function invoice(supplier, number, item) {
  const qty = randomInt(1, 6);
  const unit = randomInt(2000, 40000) / 100;
  const net = Math.round(qty * unit * 100) / 100;
  const vat = Math.round(net * 20) / 100;
  return pdf([
    { text: supplier.name },
    supplier.address,
    `VAT registration number ${supplier.vat}`,
    "",
    { text: `INVOICE ${number}` },
    `Invoice date ${iso(today)}`,
    `Due date ${iso(due)}`,
    "Bill to: Staging Test Ltd (fake), 1 Sample Street, Testford TF1 1AA",
    "",
    `${item}    ${qty} x ${f2(unit)}    ${f2(net)}    VAT 20%`,
    "",
    `Net ${f2(net)}`,
    `VAT ${f2(vat)}`,
    `Total due GBP ${f2(net + vat)}`,
    "",
    "Synthetic test document. Not a real invoice.",
  ]);
}

const SUPPLIERS = [
  { name: "Fenbrook Test Supplies Ltd", address: "1 Test Lane, Exampletown XX9 9ZZ", vat: "GB 000 0000 01" },
  { name: "Harrowgate Sample Stationery Ltd", address: "22 Mock Road, Fakeby XX8 8YY", vat: "GB 000 0000 02" },
];
const run = randomInt(10000, 99999);

// 01: one invoice. 02: the SAME file again (byte for byte) under another name, for the duplicate test.
writeFileSync(join(OUT, "01-invoice.pdf"), await invoice(SUPPLIERS[0], `FTS-${run}`, "Packing tape (box of 36)"));
copyFileSync(join(OUT, "01-invoice.pdf"), join(OUT, "02-same-invoice-again.pdf"));

// 03: a statement of account: read, then dropped as not an invoice.
writeFileSync(
  join(OUT, "03-statement.pdf"),
  await pdf([
    { text: SUPPLIERS[0].name },
    SUPPLIERS[0].address,
    "",
    { text: "STATEMENT OF ACCOUNT" },
    `Statement date ${iso(today)}`,
    "Customer: Staging Test Ltd (fake)",
    "",
    "Date          Reference      Debit      Credit     Balance",
    `${iso(new Date(today.getTime() - 40 * 86_400_000))}    FTS-${run - 3}    240.00                 240.00`,
    `${iso(new Date(today.getTime() - 25 * 86_400_000))}    Payment                   240.00         0.00`,
    `${iso(new Date(today.getTime() - 10 * 86_400_000))}    FTS-${run - 1}    180.00                 180.00`,
    "",
    "Balance due GBP 180.00",
    "",
    "This is a statement, not an invoice. Synthetic test document.",
  ]),
);

// 04: eleven different invoices, for the "more than 10 files in one email" test (the whole email is dropped).
for (let i = 1; i <= 11; i++) {
  writeFileSync(join(OUT, "04-eleven-invoices", `invoice-${String(i).padStart(2, "0")}.pdf`), await invoice(SUPPLIERS[1], `HSS-${run}-${i}`, "A4 copier paper (5 reams)"));
}

console.log(`Written to ${OUT}: 01-invoice.pdf, 02-same-invoice-again.pdf, 03-statement.pdf, 04-eleven-invoices/ (11 files).`);
