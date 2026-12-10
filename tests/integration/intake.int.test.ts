/*
  Integration test: the real intake code, signed upload flow and job queue against the LOCAL Supabase
  database and storage. Run with `npm run test:int` (it reads the local stack's URL and keys from
  `supabase status`, never from .env files). Uses a dedicated test tenant. The audit log is append-only,
  so test rows stay until `supabase db reset`; every file made here is unique so reruns never collide.
*/
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "@/lib/intake/hash";
import { enqueueJob, runWorker, scheduleDueWork } from "@/lib/jobs/queue";
import { INVOICE_BUCKET, createUploadTarget, fileExists, invoicePath } from "@/lib/storage/invoices";
import { runIntake } from "@/modules/ap/pipeline/intake";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey || !anonKey) {
  throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
}

// The queue now continues from intake into extraction (fixture mode here, with an empty index: no model is ever called).
process.env.ENCRYPTION_KEYS = `1:${randomBytes(32).toString("base64")}`;
process.env.ENCRYPTION_KEY_CURRENT = "1";
process.env.BANK_HASH_KEY = randomBytes(32).toString("base64");
process.env.AI_PROVIDER = "fixture";
const emptyIndexDir = mkdtempSync(join(tmpdir(), "clearpost-empty-index-"));
writeFileSync(join(emptyIndexDir, "index.json"), "{}");
process.env.AI_FIXTURE_INDEX = join(emptyIndexDir, "index.json");

const TENANT = "00000000-0000-4000-8000-0000000000d1";
const OTHER_TENANT = "00000000-0000-4000-8000-000000000002";
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const anon = createClient(url, anonKey, { auth: { persistSession: false } });
const stored: string[] = [];

async function uniquePdf(pages = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]).drawText(`Synthetic test page ${i + 1} ${randomBytes(8).toString("hex")}`, { x: 40, y: 780, size: 10 });
  return doc.save();
}

const blobOf = (bytes: Uint8Array, type: string) => new Blob([Buffer.from(bytes)], { type });

async function ingest(bytes: Uint8Array, opts: { contentType?: string; noFile?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  const path = invoicePath(TENANT, id);
  if (!opts.noFile) {
    const up = await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: opts.contentType ?? "application/pdf" });
    expect(up.error).toBeNull();
    stored.push(path);
  }
  const { error } = await service.from("invoices").insert({ id, tenant_id: TENANT, source: "upload", status: "received", file_path: opts.noFile ? null : path });
  expect(error).toBeNull();
  return id;
}

async function load(id: string) {
  const { data } = await service.from("invoices").select("status, file_sha256, page_count, error, checks").eq("id", id).single();
  const { data: events } = await service.from("invoice_events").select("event_type, detail, actor_type").eq("invoice_id", id).order("id");
  return { inv: data!, events: events ?? [] };
}

beforeAll(async () => {
  const { error } = await service.from("tenants").upsert({ id: TENANT, name: "Intake Test Ltd", slug: "int-intake" }, { onConflict: "id" });
  await service.from("module_entitlements").upsert({ tenant_id: TENANT, module_key: "ap" }, { onConflict: "tenant_id,module_key", ignoreDuplicates: true }); // granted explicitly (0047)
  if (error) throw error;
});

afterAll(async () => {
  if (stored.length) await service.storage.from(INVOICE_BUCKET).remove(stored);
});

describe("intake", () => {
  it("hashes a readable PDF, records its pages, logs receipt and queues extraction", async () => {
    const bytes = await uniquePdf(2);
    const id = await ingest(bytes);
    await runIntake(service, id, TENANT);
    const { inv, events } = await load(id);
    expect(inv.file_sha256).toBe(sha256Hex(bytes));
    expect(inv.page_count).toBe(2);
    expect(inv.status).toBe("extracting");
    expect(inv.error).toBeNull();
    const { data: queued } = await service.from("jobs").select("type, status").eq("tenant_id", TENANT).eq("idempotency_key", `invoice.extract:${id}`);
    expect(queued).toEqual([{ type: "invoice.extract", status: "queued" }]);
    const received = events.filter((e) => e.event_type === "invoice.received");
    expect(received).toHaveLength(1);
    expect(received[0].actor_type).toBe("system");
  });

  it("flags the later copy of an identical file as a duplicate and leaves the original alone", async () => {
    const bytes = await uniquePdf();
    const first = await ingest(bytes);
    await runIntake(service, first, TENANT);
    const second = await ingest(bytes);
    await runIntake(service, second, TENANT);

    const a = await load(first);
    const b = await load(second);
    expect(a.inv.status).toBe("extracting");
    expect(b.inv.status).toBe("flagged");
    expect((b.inv.checks as { results: { check: string; result: string }[] }).results).toEqual([{ check: "duplicate", result: "fail" }]);
    const dupEvent = b.events.find((e) => e.event_type === "invoice.duplicate_detected");
    expect((dupEvent!.detail as { duplicate_of: string }).duplicate_of).toBe(first);
    expect(b.events.some((e) => e.event_type === "invoice.received")).toBe(false);
  });

  it("resolves two identical files arriving together: exactly one is the duplicate", async () => {
    const bytes = await uniquePdf();
    const a = await ingest(bytes);
    const b = await ingest(bytes);
    await Promise.all([runIntake(service, a, TENANT), runIntake(service, b, TENANT)]);
    const statuses = [(await load(a)).inv.status, (await load(b)).inv.status].sort();
    expect(statuses).toEqual(["extracting", "flagged"]);
  });

  it("queues a truncated PDF as needs review with a reason, never as ready", async () => {
    const full = await uniquePdf();
    const id = await ingest(full.slice(0, Math.floor(full.length * 0.5)));
    await runIntake(service, id, TENANT);
    const { inv, events } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toMatch(/incomplete|damaged|could not be read/i);
    expect(events.some((e) => e.event_type === "invoice.unreadable")).toBe(true);
  });

  it("queues a PDF over the page limit as needs review", async () => {
    const id = await ingest(await uniquePdf(16));
    await runIntake(service, id, TENANT);
    const { inv } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toContain("16 pages");
  });

  it("queues a record with no stored file as needs review", async () => {
    const id = await ingest(new Uint8Array(), { noFile: true });
    await runIntake(service, id, TENANT);
    expect((await load(id)).inv.status).toBe("needs_review");
  });

  it("is safe to run twice", async () => {
    const id = await ingest(await uniquePdf());
    await runIntake(service, id, TENANT);
    await runIntake(service, id, TENANT);
    const { events } = await load(id);
    expect(events.filter((e) => e.event_type === "invoice.received")).toHaveLength(1);
  });

  it("refuses a job whose tenant does not own the invoice", async () => {
    const id = await ingest(await uniquePdf());
    await expect(runIntake(service, id, OTHER_TENANT)).rejects.toThrow(/not found/i);
    expect((await load(id)).inv.file_sha256).toBeNull();
  });

  it("runs through the job queue and marks the job succeeded", async () => {
    const id = await ingest(await uniquePdf());
    await enqueueJob(service, { tenantId: TENANT, type: "invoice.intake", payload: { invoiceId: id }, idempotencyKey: `int-intake:${id}` });
    await runWorker(service, { workerId: "int-intake", budgetMs: 15_000 });
    expect((await load(id)).inv.file_sha256).not.toBeNull();
    const { data: job } = await service.from("jobs").select("status").eq("idempotency_key", `int-intake:${id}`).single();
    expect(job!.status).toBe("succeeded");
  });
});

describe("safety net", () => {
  it("queues intake again for an uploaded invoice that was never processed", async () => {
    const id = await ingest(await uniquePdf());
    await service.from("invoices").update({ created_at: new Date(Date.now() - 30 * 60_000).toISOString() }).eq("id", id);
    await scheduleDueWork(service);
    const { data: jobs } = await service.from("jobs").select("type, status").eq("tenant_id", TENANT).like("idempotency_key", `invoice.intake:${id}:retry:%`);
    expect(jobs).toEqual([{ type: "invoice.intake", status: "queued" }]);
  });

  it("leaves a recent or already-processed invoice alone", async () => {
    const fresh = await ingest(await uniquePdf());
    const done = await ingest(await uniquePdf());
    await runIntake(service, done, TENANT);
    await service.from("invoices").update({ created_at: new Date(Date.now() - 30 * 60_000).toISOString() }).eq("id", done);
    await scheduleDueWork(service);
    const { data: jobs } = await service
      .from("jobs")
      .select("idempotency_key")
      .eq("tenant_id", TENANT)
      .or(`idempotency_key.like.invoice.intake:${fresh}:retry:%,idempotency_key.like.invoice.intake:${done}:retry:%`);
    expect(jobs).toEqual([]);
  });
});

describe("storage and signed uploads", () => {
  it("lets a browser upload a PDF to the server-chosen path with a signed token", async () => {
    const path = invoicePath(TENANT, randomUUID());
    stored.push(path);
    const target = await createUploadTarget(service, path);
    expect(await fileExists(service, path)).toBe(false);
    const up = await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(target.path, target.token, blobOf(await uniquePdf(), "application/pdf"), { contentType: "application/pdf" });
    expect(up.error).toBeNull();
    expect(await fileExists(service, path)).toBe(true);
  });

  it("rejects a disallowed content type", async () => {
    const path = invoicePath(TENANT, randomUUID());
    const target = await createUploadTarget(service, path);
    const up = await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(target.path, target.token, new Blob(["not an invoice"], { type: "text/plain" }), { contentType: "text/plain" });
    expect(up.error).not.toBeNull();
    expect(await fileExists(service, path)).toBe(false);
  });

  it("rejects a file over 10 MB", async () => {
    const path = invoicePath(TENANT, randomUUID());
    const target = await createUploadTarget(service, path);
    const big = blobOf(new Uint8Array(11 * 1024 * 1024), "application/pdf");
    const up = await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(target.path, target.token, big, { contentType: "application/pdf" });
    expect(up.error).not.toBeNull();
    expect(await fileExists(service, path)).toBe(false);
  });

  it("cannot overwrite an existing file, and a token only works for its own path", async () => {
    const path = invoicePath(TENANT, randomUUID());
    stored.push(path);
    const target = await createUploadTarget(service, path);
    const pdf = blobOf(await uniquePdf(), "application/pdf");
    expect((await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(path, target.token, pdf, { contentType: "application/pdf" })).error).toBeNull();
    const again = await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(path, target.token, pdf, { contentType: "application/pdf" });
    expect(again.error).not.toBeNull();
    const elsewhere = invoicePath(TENANT, randomUUID());
    const wrongPath = await anon.storage.from(INVOICE_BUCKET).uploadToSignedUrl(elsewhere, target.token, pdf, { contentType: "application/pdf" });
    expect(wrongPath.error).not.toBeNull();
  });

  it("gives a signed-out client no way to list or read invoice files", async () => {
    const bytes = await uniquePdf();
    const id = await ingest(bytes);
    const path = invoicePath(TENANT, id);
    const list = await anon.storage.from(INVOICE_BUCKET).list(TENANT);
    expect(list.data ?? []).toHaveLength(0);
    expect((await anon.storage.from(INVOICE_BUCKET).download(path)).error).not.toBeNull();
    const signed = await anon.storage.from(INVOICE_BUCKET).createSignedUrl(path, 60);
    expect(signed.error).not.toBeNull();
  });
});

describe("review Tier 2 (T2.7, T2.8)", () => {
  it("a retry after a failure that left only the hash finishes the intake (it used to stay 'received' for good)", async () => {
    const bytes = await uniquePdf();
    const id = await ingest(bytes);
    // As a failure straight after recording the hash leaves it.
    expect((await service.from("invoices").update({ file_sha256: "0".repeat(64) }).eq("id", id)).error).toBeNull();
    await runIntake(service, id, TENANT);
    expect((await load(id)).inv.status).toBe("extracting");
  });

  it("the same file as a rejected invoice can be sent again and is read", async () => {
    const bytes = await uniquePdf();
    const first = await ingest(bytes);
    await runIntake(service, first, TENANT);
    expect((await service.from("invoices").update({ status: "rejected" }).eq("id", first)).error).toBeNull();
    const again = await ingest(bytes);
    await runIntake(service, again, TENANT);
    expect((await load(again)).inv.status).toBe("extracting");
  });
});
