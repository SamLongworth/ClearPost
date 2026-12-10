// Where the end-to-end run points, and the one synthetic invoice it uploads. Local Supabase only: the URL and
// keys come from `supabase status`, never from .env files, and anything but the local stack is refused.
import { execSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";

export const PORT = 3100;
export const BASE_URL = `http://localhost:${PORT}`;
export const OUT = resolve("test-results", "e2e-fixture");

export function localSupabase(): { url: string; anonKey: string; serviceKey: string } {
  const s = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  if (!String(s.API_URL).startsWith("http://127.0.0.1")) throw new Error("End-to-end tests run only against the local Supabase stack.");
  return { url: s.API_URL, anonKey: s.ANON_KEY, serviceKey: s.SERVICE_ROLE_KEY };
}

/** A one-page synthetic invoice with a unique number, plus a fixture index entry so fixture mode "reads" it. */
export async function writeE2eInvoice(): Promise<{ pdfPath: string; indexPath: string; number: string; supplier: string; gross: string }> {
  mkdirSync(OUT, { recursive: true });
  const number = `E2E-${randomInt(100000, 999999)}`;
  const supplier = "Fenbrook Test Supplies Ltd";
  const date = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  // A unique amount too: otherwise each run is rightly a duplicate (same supplier, total and date) of the last.
  const unit = randomInt(1000, 99999) / 100;
  const net = Math.round(unit * 2 * 100) / 100;
  const vat = Math.round(net * 20) / 100;
  const gross = Math.round((net + vat) * 100) / 100;
  const f2 = (n: number) => n.toFixed(2);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = [supplier, "1 Test Lane, Exampletown XX9 9ZZ", "", `INVOICE ${number}`, `Date ${date}`, "", `Test widgets   2 x ${f2(unit)}   ${f2(net)}   VAT 20%`, "", `Net ${f2(net)}`, `VAT ${f2(vat)}`, `Total due ${f2(gross)}`];
  lines.forEach((t, i) => page.drawText(t, { x: 56, y: 780 - i * 20, size: 12, font }));
  const bytes = await doc.save();
  const pdfPath = join(OUT, `${number}.pdf`);
  writeFileSync(pdfPath, bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const truth = {
    doc_type: "invoice", supplier_name: supplier, supplier_address: "1 Test Lane, Exampletown XX9 9ZZ", invoice_number: number, invoice_date: date,
    due_date: null, currency: "GBP", po_number: null, payment_terms: null, vat_number: null, company_number: null, net, vat, gross, bank: null,
    lines: [{ description: "Test widgets", quantity: 2, unit_amount: unit, vat_rate: 20, net, vat }],
  };
  const indexPath = join(OUT, "index.json");
  writeFileSync(indexPath, JSON.stringify({ [sha]: { id: number, doc_type: "invoice", truth, nominal: null } }));
  return { pdfPath, indexPath, number, supplier, gross: gross.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
}

/** Runs the test server's queued jobs now, as the cron does in production (/api/worker, test secret). */
export async function runQueuedJobs(): Promise<void> {
  const res = await fetch(`${BASE_URL}/api/worker`, { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` } });
  if (!res.ok) throw new Error(`The worker did not run (${res.status}).`);
}
