/*
  npm run test:volume  (LOCAL Supabase only; stage E)

  500 synthetic invoices arrive at once in a fresh organisation and the real worker processes them: intake,
  reading (fixture mode: recorded readings, no AI call, no cost) and the checks. Measures how long the queue
  takes to drain, the throughput, and that nothing fails or is processed twice. Writes docs/volume-test.md.
*/
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import world from "../evals/world.json";
import { sha256Hex } from "@/lib/intake/hash";
import { enqueueJob, runWorker } from "@/lib/jobs/queue";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { seedReferenceData } from "@/modules/demo/seed";

const N = Number(process.env.VOLUME_COUNT ?? 500);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;

it(`processes ${N} invoices arriving at once`, async () => {
  if (!url?.startsWith("http://127.0.0.1") || !key) throw new Error("The volume test runs only against the local Supabase stack: npm run test:volume");
  const service = createClient(url, key, { auth: { persistSession: false } });
  const dir = mkdtempSync(join(tmpdir(), "clearpost-volume-"));
  const tenantId = randomUUID();
  const stored: string[] = [];
  try {
    expect((await service.from("tenants").insert({ id: tenantId, name: "Volume Test Ltd", slug: `volume-${tenantId.slice(0, 8)}`, is_sample: true })).error).toBeNull();
    await seedReferenceData(service, tenantId);

    // N unique documents and their recorded readings (one per supplier in turn; unique numbers and amounts).
    const suppliers = world.suppliers;
    const index: Record<string, unknown> = {};
    const docs: { id: string; bytes: Uint8Array }[] = [];
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      const sup = suppliers[i % suppliers.length] as { name: string; address?: string; tax_number?: string };
      const number = `VOL-${tenantId.slice(0, 4)}-${String(i).padStart(4, "0")}`;
      const net = Math.round((100 + i * 3.17) * 100) / 100;
      const vat = Math.round(net * 20) / 100;
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([595, 842]);
      [sup.name, `INVOICE ${number}`, "Date 2026-11-20", `Net ${net.toFixed(2)}  VAT ${vat.toFixed(2)}  Total ${(net + vat).toFixed(2)}`].forEach((t, j) => page.drawText(t, { x: 56, y: 780 - j * 20, size: 12, font }));
      const bytes = await doc.save();
      index[sha256Hex(bytes)] = {
        id: number,
        doc_type: "invoice",
        nominal: null,
        truth: {
          supplier_name: sup.name, supplier_address: sup.address ?? null, vat_number: sup.tax_number ?? null, company_number: null, invoice_number: number,
          invoice_date: "2026-11-20", due_date: "2026-12-20", currency: "GBP", po_number: null, payment_terms: null, net, vat, gross: Math.round((net + vat) * 100) / 100,
          bank: null, lines: [{ description: "Volume test services", quantity: 1, unit_amount: net, net, vat_rate: 20 }],
        },
      };
      docs.push({ id: randomUUID(), bytes });
    }
    writeFileSync(join(dir, "index.json"), JSON.stringify(index));
    const generatedMs = Date.now() - t0;

    // The worker builds its own dependencies from the environment: fixture mode with this index.
    process.env.AI_PROVIDER = "fixture";
    process.env.AI_FIXTURE_INDEX = join(dir, "index.json");
    process.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 3).toString("base64")}`;
    process.env.ENCRYPTION_KEY_CURRENT = "1";
    process.env.BANK_HASH_KEY = Buffer.alloc(32, 4).toString("base64");

    // Arrival: files stored, invoices created, intake queued (as uploads and emails do).
    const t1 = Date.now();
    for (const d of docs) {
      const path = invoicePath(tenantId, d.id);
      const up = await service.storage.from(INVOICE_BUCKET).upload(path, d.bytes, { contentType: "application/pdf" });
      expect(up.error).toBeNull();
      stored.push(path);
      expect((await service.from("invoices").insert({ id: d.id, tenant_id: tenantId, source: "upload", status: "received", file_path: path })).error).toBeNull();
      await enqueueJob(service, { tenantId, type: "invoice.intake", payload: { invoiceId: d.id }, idempotencyKey: `invoice.intake:${d.id}` });
    }
    const arrivalMs = Date.now() - t1;

    // Drain: the real worker, in passes as the scheduled worker would run, until nothing of this tenant is queued.
    const t2 = Date.now();
    let passes = 0;
    let processed = 0;
    for (;;) {
      const { count } = await service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).in("status", ["queued", "running"]);
      if (!count || Date.now() - t2 > 15 * 60_000) break;
      const ran = (await runWorker(service, { workerId: "volume", budgetMs: 60_000, batch: 10 })).processed;
      processed += ran;
      passes++;
      if (ran === 0) {
        // Only retries are left, waiting for their backoff: wait until the first is due (as the next scheduled run would).
        const { data: next } = await service.from("jobs").select("run_after").eq("tenant_id", tenantId).eq("status", "queued").order("run_after").limit(1).maybeSingle();
        const wait = next ? Math.min(90_000, Math.max(500, new Date(next.run_after as string).getTime() - Date.now() + 250)) : 500;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
    const drainMs = Date.now() - t2;

    const { data: rows } = await service.from("invoices").select("status").eq("tenant_id", tenantId);
    const byStatus: Record<string, number> = {};
    for (const r of rows ?? []) byStatus[r.status as string] = (byStatus[r.status as string] ?? 0) + 1;
    // Counted by the database (a plain select returns at most 1,000 rows).
    const jobCount = async (f: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => (await f(base())).count ?? 0;
    const base = () => service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
    const perJob = await jobCount((q) => q);
    const dead = await jobCount((q) => q.eq("status", "dead"));
    const retried = await jobCount((q) => q.gt("attempts", 1));
    const { count: reads } = await service.from("invoice_events").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("event_type", "invoice.extracted");

    const perMinute = Math.round((N / (drainMs / 60_000)) * 10) / 10;
    const report = `# Volume test (stage E)

Run ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC on the local stack, with \`npm run test:volume\` (tasks/volume.task.ts).

${N} synthetic invoices arrive at once in a fresh organisation (the evaluation world's 13 suppliers in turn), and the
real worker processes them: intake, reading in fixture mode (recorded readings: no AI is called) and the checks.

| Measure | Result |
| --- | --- |
| Invoices | ${N} |
| Arrival (store the file, create the invoice, queue intake) | ${(arrivalMs / 1000).toFixed(1)} s |
| Queue drained (intake, reading, checks) | ${(drainMs / 1000).toFixed(1)} s, in ${passes} worker pass${passes === 1 ? "" : "es"} (including any wait for a retry's backoff) |
| Throughput | ${perMinute} invoices a minute |
| Jobs (this organisation) | ${perJob}: ${retried} needed a retry and succeeded on it, **${dead} stopped** |
| Read exactly once | ${reads} of ${N} |
| Final statuses | ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(", ")} |

What this shows: the queue drains a burst of ${N} invoices without failures or double processing, and the database
copes with the queries the checks make as the organisation grows (duplicate checks look at all earlier invoices).

What it does not measure: the AI's own time (live reading takes a few seconds per invoice, within the spending caps),
Xero's rate limits on posting, or hosted latency. On the free plan the scheduled worker runs once a day; in
production it runs every ten minutes, and uploads, emails and approvals start it straight away.

(Synthetic PDFs generated in ${(generatedMs / 1000).toFixed(1)} s, not counted above.)
`;
    writeFileSync(join(process.cwd(), "docs", "volume-test.md"), report);
    console.log(report);

    expect(dead).toBe(0);
    expect(reads).toBe(N);
    expect(byStatus.received ?? 0).toBe(0);
    expect(byStatus.extracting ?? 0).toBe(0);
  } finally {
    for (let i = 0; i < stored.length; i += 100) await createClient(url, key, { auth: { persistSession: false } }).storage.from(INVOICE_BUCKET).remove(stored.slice(i, i + 100));
    rmSync(dir, { recursive: true, force: true });
  }
}, 1_800_000);
