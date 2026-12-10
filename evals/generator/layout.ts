// Lays out synthetic invoices, credit notes, statements and other documents on a Canvas.
import type { Canvas, TextOpts } from "./canvas.ts";
import { PAGE_W } from "./canvas.ts";
import type { Truth } from "./types.ts";

export type DateFmt = "dmy_slash" | "d_long" | "d_mon_short" | "iso" | "us_long" | "ordinal" | "de";
export type MoneyFmt = { sym: string; style: "uk" | "eu"; neg: "minus" | "brackets" };
export type Template = "classic" | "boxed" | "compact";

export type Labels = { invoice: string; number: string; date: string; due: string; po: string; terms: string; billTo: string; net: string; vat: string; total: string; desc: string; qty: string; unit: string; rate: string; amount: string; payment: string };
export const EN: Labels = { invoice: "INVOICE", number: "Invoice no.", date: "Date", due: "Due date", po: "PO number", terms: "Payment terms", billTo: "Bill to", net: "Net total", vat: "VAT", total: "Total due", desc: "Description", qty: "Qty", unit: "Unit price", rate: "VAT %", amount: "Net amount", payment: "Payment details" };
export const DE: Labels = { invoice: "RECHNUNG", number: "Rechnungsnr.", date: "Datum", due: "Faellig am", po: "Bestellnr.", terms: "Zahlungsbedingung", billTo: "Rechnung an", net: "Nettobetrag", vat: "MwSt.", total: "Gesamtbetrag", desc: "Beschreibung", qty: "Menge", unit: "Einzelpreis", rate: "MwSt. %", amount: "Netto", payment: "Bankverbindung" };

export type InvoiceRender = {
  truth: Truth;
  template: Template;
  title: string; // e.g. INVOICE, TAX INVOICE, CREDIT NOTE
  labels?: Labels;
  dateFmt: DateFmt;
  money: MoneyFmt;
  billTo: string[];
  bankStyle: 0 | 1 | 2;
  vatColumn: boolean;
  extraNotes: string[];
  /** Print this many extra copies of the table rows (for multi-page cases the lines are already long). */
  footerNote?: string;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const DE_MONTHS = ["Januar", "Februar", "Maerz", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

export function fmtDate(iso: string, f: DateFmt): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
  switch (f) {
    case "dmy_slash": return `${dd}/${mm}/${y}`;
    case "d_long": return `${d} ${MONTHS[m - 1]} ${y}`;
    case "d_mon_short": return `${dd}-${MON3[m - 1]}-${String(y).slice(2)}`;
    case "iso": return iso;
    case "us_long": return `${MONTHS[m - 1]} ${d}, ${y}`;
    case "ordinal": return `${ord(d)} ${MONTHS[m - 1]} ${y}`;
    case "de": return `${d}. ${DE_MONTHS[m - 1]} ${y}`;
  }
}

export function fmtMoney(n: number, f: MoneyFmt, withSym = true): string {
  const abs = Math.abs(n);
  const fixed = abs.toFixed(2);
  const [intPart, dec] = fixed.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, f.style === "uk" ? "," : ".");
  const body = f.style === "uk" ? `${grouped}.${dec}` : `${grouped},${dec}`;
  const withCur = !withSym || !f.sym ? body : f.style === "uk" ? `${f.sym}${body}` : `${body} ${f.sym}`;
  if (n < 0 && Math.round(abs * 100) > 0) return f.neg === "brackets" ? `(${withCur})` : `-${withCur}`;
  return withCur;
}

export function wrap(c: Canvas, text: string, width: number, o?: TextOpts): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (c.measure(next, o) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** A canvas that draws nothing but measures like the real one, to count pages first. */
function dryCanvas(real: Canvas): { canvas: Canvas; pages: () => number } {
  let pages = 0;
  return {
    canvas: { newPage: () => void pages++, measure: real.measure, text: () => {}, line: () => {}, rect: () => {} },
    pages: () => pages,
  };
}

const MUTED = "#555555";
const LIGHT = "#dddddd";

function bankLines(b: { sort_code: string; account_number: string }, style: 0 | 1 | 2): string[] {
  const sc = b.sort_code;
  const acc = b.account_number;
  if (style === 0) return [`Bank transfer: Sort code ${sc}   Account no. ${acc}`];
  if (style === 1) return [`Sort code: ${sc.replace(/-/g, " ")}`, `Account: ${acc.slice(0, 4)} ${acc.slice(4)}`];
  return [`Sort code ${sc.replace(/-/g, "")}`, `Account number ${acc}`];
}

export function drawInvoice(real: Canvas, spec: InvoiceRender): number {
  const dry = dryCanvas(real);
  render(dry.canvas, spec, 0);
  const total = dry.pages();
  render(real, spec, total);
  return total;
}

function render(c: Canvas, spec: InvoiceRender, totalPages: number): void {
  const t = spec.truth;
  const L = spec.labels ?? EN;
  const credit = t.doc_type === "credit_note";
  const sign = credit ? -1 : 1;
  const money = (n: number, sym = false) => fmtMoney(n * sign, spec.money, sym);
  const mono = spec.template === "compact";
  const base: TextOpts = { size: mono ? 9 : 10, mono };
  const bold: TextOpts = { ...base, bold: true };
  const muted: TextOpts = { ...base, color: MUTED, size: mono ? 8 : 9 };
  const R = 547;
  let page = 0;

  const footer = () => {
    const parts = [t.company_number ? `Registered in England and Wales No. ${t.company_number}` : null, t.vat_number ? `VAT Reg. No. ${t.vat_number}` : null].filter(Boolean);
    if (parts.length) c.text(PAGE_W / 2, 812, parts.join("  |  "), { ...muted, size: 7.5, align: "center", mono });
    if (totalPages > 1) c.text(R, 826, `Page ${page} of ${totalPages}`, { ...muted, size: 8, align: "right", mono });
  };

  const header = (): number => {
    page++;
    c.newPage();
    const addr = t.supplier_address.split(", ");
    const meta: [string, string][] = [[L.number, t.invoice_number], [L.date, fmtDate(t.invoice_date, spec.dateFmt)]];
    if (t.due_date) meta.push([L.due, fmtDate(t.due_date, spec.dateFmt)]);
    if (t.po_number) meta.push([L.po, t.po_number]);
    if (t.payment_terms && spec.template !== "classic") meta.push([L.terms, t.payment_terms]);

    if (spec.template === "classic") {
      c.text(48, 62, t.supplier_name, { size: 16, bold: true });
      addr.forEach((a, i) => c.text(48, 78 + i * 11, a, muted));
      c.text(R, 62, spec.title, { size: 20, bold: true, align: "right" });
      meta.forEach(([k, v], i) => {
        c.text(400, 92 + i * 14, k, { ...base, color: MUTED });
        c.text(R, 92 + i * 14, v, { ...base, bold: true, align: "right" });
      });
      c.text(48, 168, L.billTo, { ...base, color: MUTED });
      spec.billTo.forEach((b, i) => c.text(48, 182 + i * 12, b, i === 0 ? bold : base));
      return 262;
    }
    if (spec.template === "boxed") {
      c.rect(0, 0, PAGE_W, 74, { fill: "#1f2d3d" });
      c.text(48, 46, t.supplier_name, { size: 17, bold: true, color: "#ffffff" });
      c.text(R, 46, spec.title, { size: 15, bold: true, color: "#ffffff", align: "right" });
      addr.forEach((a, i) => c.text(48, 100 + i * 11, a, muted));
      const bx = 330;
      meta.forEach(([k, v], i) => {
        const y = 92 + i * 24;
        c.rect(bx, y, R - bx, 24, { stroke: "#999999", lw: 0.5 });
        c.text(bx + 8, y + 15.5, k, { ...base, color: MUTED, size: 8.5 });
        c.text(R - 8, y + 15.5, v, { ...base, bold: true, align: "right" });
      });
      const billY = 92 + Math.max(meta.length, 4) * 24 + 18;
      c.text(48, billY, L.billTo, { ...base, color: MUTED });
      spec.billTo.forEach((b, i) => c.text(48, billY + 14 + i * 12, b, i === 0 ? bold : base));
      return billY + 14 + spec.billTo.length * 12 + 30;
    }
    // compact (monospace, left aligned)
    c.text(48, 56, t.supplier_name.toUpperCase(), { ...bold, size: 12 });
    addr.forEach((a, i) => c.text(48, 70 + i * 10, a, muted));
    c.text(48, 118, `*** ${spec.title} ***`, bold);
    meta.forEach(([k, v], i) => c.text(48, 136 + i * 11, `${k.padEnd(16, ".")} ${v}`, base));
    const by = 136 + meta.length * 11 + 14;
    c.text(48, by, `${L.billTo}:`, base);
    spec.billTo.forEach((b, i) => c.text(48, by + 11 + i * 10, b, base));
    return by + 11 + spec.billTo.length * 10 + 24;
  };

  const continuation = (): number => {
    page++;
    c.newPage();
    c.text(48, 52, `${t.supplier_name} - ${spec.title} ${t.invoice_number}`, { ...base, bold: true });
    return 80;
  };

  // Column positions
  const cDesc = 48;
  const cQty = spec.vatColumn ? 292 : 350;
  const cUnit = spec.vatColumn ? 352 : 430;
  const cRate = spec.vatColumn ? 396 : 478;
  const cVat = 466;
  const cNet = R;
  const descW = (spec.vatColumn ? cQty - 24 : cQty - 24) - cDesc;

  const tableHead = (y: number): number => {
    if (spec.template === "boxed") c.rect(cDesc - 6, y - 12, R - cDesc + 12, 20, { fill: "#e9edf1" });
    else c.line(cDesc - 6, y + 7, R + 2, y + 7, 0.8, "#333333");
    const h: TextOpts = { ...base, bold: true, size: base.size! - 0.5 };
    c.text(cDesc, y, L.desc, h);
    c.text(cQty, y, L.qty, { ...h, align: "right" });
    c.text(cUnit, y, L.unit, { ...h, align: "right" });
    c.text(cRate, y, L.rate, { ...h, align: "right" });
    if (spec.vatColumn) c.text(cVat, y, "VAT", { ...h, align: "right" });
    c.text(cNet, y, L.amount, { ...h, align: "right" });
    return y + 20;
  };

  let y = tableHead(header());
  const rowH = mono ? 11 : 12;

  for (const line of t.lines) {
    const wrapped = wrap(c, line.description, descW, base);
    const h = wrapped.length * rowH + 6;
    if (y + h > 770) {
      footer();
      y = tableHead(continuation());
    }
    wrapped.forEach((w, i) => c.text(cDesc, y + i * rowH, w, base));
    c.text(cQty, y, String(line.quantity).replace(".", spec.money.style === "eu" ? "," : "."), { ...base, align: "right" });
    c.text(cUnit, y, fmtMoney(line.unit_amount, spec.money, false), { ...base, align: "right" });
    c.text(cRate, y, `${line.vat_rate}%`, { ...base, align: "right" });
    if (spec.vatColumn) c.text(cVat, y, fmtMoney(line.vat * sign, spec.money, false), { ...base, align: "right" });
    c.text(cNet, y, fmtMoney(line.net * sign, spec.money, false), { ...base, align: "right" });
    y += h;
    if (spec.template !== "compact") c.line(cDesc - 6, y - rowH - 1, R + 2, y - rowH - 1, 0.3, LIGHT);
  }

  // Totals block: group VAT by rate
  const byRate = new Map<number, number>();
  for (const l of t.lines) byRate.set(l.vat_rate, (byRate.get(l.vat_rate) ?? 0) + l.vat);
  const rates = [...byRate.keys()].sort((a, b) => b - a);
  // The printed VAT must be the case's VAT total, even when a case deliberately makes it disagree with the
  // lines (totals-3): put any difference on the highest-rate row, so the document prints what the truth says.
  const lineVat = [...byRate.values()].reduce((s, v) => s + v, 0);
  if (rates.length > 0 && Math.abs(lineVat - t.vat) > 0.004) byRate.set(rates[0], Math.round(((byRate.get(rates[0]) ?? 0) + t.vat - lineVat) * 100) / 100);
  const totalsH = (2 + rates.length) * 16 + 90 + spec.extraNotes.length * 24;
  if (y + totalsH > 780) {
    footer();
    y = continuation();
  }
  y += 10;
  const labelX = 380;
  c.text(labelX, y, L.net, base);
  c.text(R, y, money(t.net, true), { ...base, align: "right" });
  y += 16;
  for (const r of rates) {
    c.text(labelX, y, rates.length === 1 && r === 0 ? `${L.vat} (no VAT charged)` : `${L.vat} @ ${r}%`, base);
    c.text(R, y, money(byRate.get(r) ?? 0, true), { ...base, align: "right" });
    y += 16;
  }
  c.line(labelX, y - 6, R, y - 6, 0.8, "#333333");
  c.text(labelX, y + 6, credit ? "Credit total" : L.total, { ...bold, size: base.size! + 1 });
  c.text(R, y + 6, money(t.gross, true), { ...bold, size: base.size! + 1, align: "right" });
  y += 36;

  if (t.bank) {
    c.text(48, y, L.payment, bold);
    bankLines(t.bank, spec.bankStyle).forEach((b, i) => c.text(48, y + 14 + i * 12, b, base));
    y += 14 + bankLines(t.bank, spec.bankStyle).length * 12 + 12;
  }
  if (t.payment_terms && spec.template !== "compact") {
    c.text(48, y, `Terms: ${t.payment_terms}`, muted);
    y += 14;
  }
  for (const note of spec.extraNotes) {
    const lines = wrap(c, note, 480, muted);
    lines.forEach((l, i) => c.text(48, y + i * 10, l, muted));
    y += lines.length * 10 + 8;
  }
  if (spec.footerNote) c.text(48, y + 4, spec.footerNote, muted);
  footer();
}

// ---------------------------------------------------------------- statements and other documents

export type StatementRow = { date: string; ref: string; description: string; debit: number | null; credit: number | null; balance: number };
export type StatementRender = { supplierName: string; supplierAddress: string; customer: string[]; statementDate: string; rows: StatementRow[]; dateFmt: DateFmt; money: MoneyFmt };

export function drawStatement(c: Canvas, s: StatementRender): number {
  c.newPage();
  c.text(48, 62, s.supplierName, { size: 16, bold: true });
  s.supplierAddress.split(", ").forEach((a, i) => c.text(48, 78 + i * 11, a, { size: 9, color: MUTED }));
  c.text(547, 62, "STATEMENT OF ACCOUNT", { size: 15, bold: true, align: "right" });
  c.text(547, 82, `Statement date: ${fmtDate(s.statementDate, s.dateFmt)}`, { size: 10, align: "right" });
  s.customer.forEach((l, i) => c.text(48, 170 + i * 12, l, { size: 10, bold: i === 0 }));
  let y = 240;
  c.line(42, y + 6, 549, y + 6, 0.8);
  const head: [string, number, "left" | "right"][] = [["Date", 48, "left"], ["Reference", 118, "left"], ["Description", 200, "left"], ["Debit", 410, "right"], ["Credit", 470, "right"], ["Balance", 547, "right"]];
  head.forEach(([h, x, a]) => c.text(x, y, h, { size: 9, bold: true, align: a }));
  y += 22;
  for (const r of s.rows) {
    c.text(48, y, fmtDate(r.date, s.dateFmt), { size: 9 });
    c.text(118, y, r.ref, { size: 9 });
    c.text(200, y, r.description, { size: 9 });
    if (r.debit !== null) c.text(410, y, fmtMoney(r.debit, s.money, false), { size: 9, align: "right" });
    if (r.credit !== null) c.text(470, y, fmtMoney(r.credit, s.money, false), { size: 9, align: "right" });
    c.text(547, y, fmtMoney(r.balance, s.money, false), { size: 9, align: "right" });
    y += 16;
  }
  c.line(42, y, 549, y, 0.6);
  c.text(380, y + 20, "Balance due", { size: 10, bold: true });
  c.text(547, y + 20, fmtMoney(s.rows[s.rows.length - 1].balance, s.money, true), { size: 10, bold: true, align: "right" });
  c.text(48, y + 60, "This statement lists transactions on your account. It is not a request for payment of any single item.", { size: 8, color: MUTED });
  return 1;
}

export type OtherKind = "remittance" | "delivery_note" | "letter" | "blank";
export type OtherRender = { kind: OtherKind; fromName: string; fromAddress: string; toName: string; reference: string; date: string; dateFmt: DateFmt; lines: string[] };

export function drawOther(c: Canvas, o: OtherRender): number {
  c.newPage();
  if (o.kind === "blank") return 1;
  c.text(48, 62, o.fromName, { size: 15, bold: true });
  o.fromAddress.split(", ").forEach((a, i) => c.text(48, 78 + i * 11, a, { size: 9, color: MUTED }));
  const title = o.kind === "remittance" ? "REMITTANCE ADVICE" : o.kind === "delivery_note" ? "DELIVERY NOTE" : "";
  if (title) c.text(547, 62, title, { size: 16, bold: true, align: "right" });
  c.text(547, 84, `${o.kind === "letter" ? "" : "Ref: " + o.reference + "   "}${fmtDate(o.date, o.dateFmt)}`, { size: 10, align: "right" });
  c.text(48, 168, o.toName, { size: 10, bold: true });
  let y = 210;
  for (const l of o.lines) {
    const w = wrap(c, l, 480, { size: 10 });
    w.forEach((x, i) => c.text(48, y + i * 13, x, { size: 10 }));
    y += w.length * 13 + 8;
  }
  return 1;
}
