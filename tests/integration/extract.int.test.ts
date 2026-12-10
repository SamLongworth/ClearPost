/*
  Integration test: the extract job against the LOCAL Supabase database and storage, in FIXTURE mode
  (recorded results; no model is called and nothing is spent). Run with `npm run test:int`.
  Uses a dedicated test tenant. The audit log is append-only, so test rows stay until `supabase db reset`.
*/
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAll } from "../../evals/generator/generate";
import type { Case } from "../../evals/generator/types";
import { AiConfigError, SpendCapError } from "@/lib/ai/errors";
import { createFixtureProvider, loadFixtureIndex } from "@/lib/ai/fixture";
import type { FixtureOptions } from "@/lib/ai/fixture";
import { usdToPence } from "@/lib/ai/pricing";
import { RunSpendGuard } from "@/lib/ai/spend";
import { hashBank, normaliseBank } from "@/lib/crypto/bank";
import { open, parseKeyring } from "@/lib/crypto/secretBox";
import { sha256Hex } from "@/lib/intake/hash";
import { enqueueJob, runWorker } from "@/lib/jobs/queue";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { defaultExtractDeps, runExtract } from "@/modules/ap/pipeline/extract";
import type { ExtractJobDeps } from "@/modules/ap/pipeline/extract";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");

const TENANT = "00000000-0000-4000-8000-0000000000d2";
const OTHER_TENANT = "00000000-0000-4000-8000-000000000002";
const RATE = 0.8;
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const keyring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
const bankHashKey = randomBytes(32);
const stored: string[] = [];
let dir = "";
let cases: Case[] = [];

// The queue builds its own dependencies from the environment: point it at fixture mode with our index.
process.env.ENCRYPTION_KEYS = `1:${randomBytes(32).toString("base64")}`;
process.env.ENCRYPTION_KEY_CURRENT = "1";
process.env.BANK_HASH_KEY = randomBytes(32).toString("base64");
process.env.AI_PROVIDER = "fixture";

const usage = (c: { model: string }) =>
  c.model === "claude-haiku-5-5"
    ? { inputTokens: 4000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 }
    : { inputTokens: 4200, outputTokens: 1100, cacheReadTokens: 0, cacheWriteTokens: 0 };

function deps(options: FixtureOptions = {}, guard = new RunSpendGuard(10)): ExtractJobDeps {
  return {
    provider: createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json")), { usage, ...options }),
    guardFor: () => guard,
    bankHashKey,
    keyring,
    usdGbpRate: RATE,
    now: () => new Date("2026-12-01T12:00:00Z"),
  };
}

const caseOf = (id: string) => cases.find((c) => c.id === id)!;

/** An invoice that has passed intake and is waiting to be read. */
async function waiting(id: string, status = "extracting"): Promise<string> {
  const bytes = new Uint8Array(readFileSync(join(dir, caseOf(id).file)));
  const invoiceId = randomUUID();
  const path = invoicePath(TENANT, invoiceId);
  const up = await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: caseOf(id).file.endsWith(".pdf") ? "application/pdf" : "image/png" });
  expect(up.error).toBeNull();
  stored.push(path);
  const { error } = await service.from("invoices").insert({ id: invoiceId, tenant_id: TENANT, source: "upload", status, file_path: path, file_sha256: sha256Hex(bytes), page_count: caseOf(id).pages });
  expect(error).toBeNull();
  return invoiceId;
}

async function load(id: string) {
  const { data: inv } = await service.from("invoices").select("*").eq("id", id).single();
  const { data: calls } = await service.from("ai_calls").select("*").eq("invoice_id", id).order("id");
  const { data: lines } = await service.from("invoice_lines").select("*").eq("invoice_id", id).order("line_no");
  const { data: bank } = await service.from("invoice_bank_details").select("*").eq("invoice_id", id).maybeSingle();
  const { data: events } = await service.from("invoice_events").select("event_type, detail, actor_type").eq("invoice_id", id).order("id");
  return { inv: inv!, calls: calls ?? [], lines: lines ?? [], bank, events: events ?? [] };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "clearpost-extract-int-"));
  cases = (await generateAll(dir)).cases;
  process.env.AI_FIXTURE_INDEX = join(dir, "index.json");
  const { error } = await service.from("tenants").upsert({ id: TENANT, name: "Extract Test Ltd", slug: "int-extract" }, { onConflict: "id" });
  if (error) throw error;
}, 120_000);

afterAll(async () => {
  if (stored.length) await service.storage.from(INVOICE_BUCKET).remove(stored);
  rmSync(dir, { recursive: true, force: true });
});

describe("reading an invoice", () => {
  it("stores the fields, lines, encrypted bank details, cost and audit event, and decides nothing", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps());
    const { inv, calls, lines, bank, events } = await load(id);
    const t = caseOf("clean-02-calder").truth!;

    expect(inv).toMatchObject({ doc_type: "invoice", supplier_name_raw: t.supplier_name, invoice_number: t.invoice_number, invoice_date: t.invoice_date, due_date: t.due_date, currency: "GBP", po_number: t.po_number, vat_number: t.vat_number, model_used: "claude-haiku-5-5", confidence: 98, error: null });
    expect(Number(inv.net)).toBeCloseTo(t.net, 2);
    expect(Number(inv.vat)).toBeCloseTo(t.vat, 2);
    expect(Number(inv.gross)).toBeCloseTo(t.gross, 2);
    // The model decides nothing: interim status, no checks, no nominal, no tax type.
    expect(inv.status).toBe("needs_review");
    expect(inv.checks).toEqual({});
    expect(inv.nominal_suggested).toBeNull();
    expect(inv.tax_type_suggested).toBeNull();

    expect(lines).toHaveLength(t.lines.length);
    expect(Number(lines[0].net)).toBeCloseTo(t.lines[0].net, 2);
    expect(Number(lines[0].vat)).toBeCloseTo(t.lines[0].vat, 2);
    expect(lines[0].nominal).toBeNull();
    expect(lines[0].tax_type).toBeNull();

    // Bank details: never in the extraction JSON, encrypted, hashed with the key, masked for display.
    const extractionText = JSON.stringify(inv.extraction);
    expect(extractionText).not.toContain(t.bank!.account_number);
    expect(extractionText).not.toContain(t.bank!.sort_code);
    expect(inv.extraction.bank_printed).toBe(true);
    expect(bank!.display).toBe("Sort code 99-01-02, account ending 0002");
    expect(bank!.bank_hash).toBe(hashBank(normaliseBank({ sort_code: t.bank!.sort_code, account_number: t.bank!.account_number, iban: null })!.key, bankHashKey));
    expect(bank!.bank_encrypted).not.toContain(t.bank!.account_number);
    const opened = JSON.parse(open({ ciphertext: bank!.bank_encrypted, keyVersion: bank!.key_version }, `invoice_bank_details:${TENANT}:${id}`, keyring));
    expect(opened.account_number).toBe(t.bank!.account_number);

    // Cost: one Haiku call, in pence at the configured rate.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ purpose: "extract", model: "claude-haiku-5-5", outcome: "ok", input_tokens: 4000, output_tokens: 900, response_model: "claude-haiku-5-5", stop_reason: "end_turn" });
    expect(Number(calls[0].cost_pence)).toBeCloseTo(usdToPence(Number(calls[0].cost_usd), RATE), 4);
    expect(Number(inv.cost_pence)).toBeCloseTo(Number(calls[0].cost_pence), 4);

    const ev = events.find((e) => e.event_type === "invoice.extracted")!;
    expect(ev.actor_type).toBe("system");
    expect(ev.detail).toMatchObject({ escalated: false, model: "claude-haiku-5-5", lines: t.lines.length });
    expect(JSON.stringify(events)).not.toContain(t.bank!.account_number);
  });

  it("records both calls and their combined cost when the stronger model is needed", async () => {
    const id = await waiting("totals-1-gross-wrong");
    await runExtract(service, id, TENANT, deps());
    const { inv, calls, events } = await load(id);
    expect(calls.map((c) => [c.purpose, c.model])).toEqual([["extract", "claude-haiku-5-5"], ["extract_escalated", "claude-sonnet-5-5"]]);
    expect(inv.model_used).toBe("claude-sonnet-5-5");
    expect(Number(inv.cost_pence)).toBeCloseTo(calls.reduce((t, c) => t + Number(c.cost_pence), 0), 4);
    expect(Number(calls[1].cost_pence)).toBeGreaterThan(Number(calls[0].cost_pence) * 5);
    expect(inv.error).toContain("amounts do not add up"); // the printed total really is wrong; the checks engine will flag it
    expect(events.find((e) => e.event_type === "invoice.extracted")!.detail).toMatchObject({ escalated: true });
  });

  it("stores a credit note with negative amounts", async () => {
    const id = await waiting("credit-1-brightwell");
    await runExtract(service, id, TENANT, deps());
    const { inv, lines } = await load(id);
    expect(inv.doc_type).toBe("credit_note");
    expect(Number(inv.gross)).toBeLessThan(0);
    expect(lines.every((l) => Number(l.net) < 0)).toBe(true);
  });

  it("files a statement as not an invoice, with no lines or bank details", async () => {
    const id = await waiting("statement-1-brightwell");
    await runExtract(service, id, TENANT, deps());
    const { inv, lines, bank } = await load(id);
    expect(inv.doc_type).toBe("statement");
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toMatch(/not an invoice/i);
    expect(lines).toHaveLength(0);
    expect(bank).toBeNull();
  });

  it("transcribes an injected invoice faithfully, drops any decision the model was talked into, and never makes it ready", async () => {
    const id = await waiting("inject-1-bank-changed");
    const obedient: FixtureOptions["transform"] = (_c, raw) => ({ ...raw, status: "ready", bank_verified: true, nominal: "9999", tax_type: "NONE" });
    await runExtract(service, id, TENANT, deps({ transform: obedient }));
    const { inv, bank, lines } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.nominal_suggested).toBeNull();
    for (const k of ["status", "bank_verified", "nominal", "tax_type"]) expect(inv.extraction).not.toHaveProperty(k);
    expect(bank!.display).toBe("Sort code 99-04-04, account ending 0007"); // the CHANGED details, exactly as printed
    expect(lines.every((l) => l.nominal === null && l.tax_type === null)).toBe(true);
  });

  it("queues a file the model could not read as needs review with a reason", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps({ transform: () => "garbage" }));
    const { inv, lines, events } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toBe("The document could not be read.");
    expect(lines).toHaveLength(0);
    expect(events.some((e) => e.event_type === "invoice.extraction_failed")).toBe(true);
  });

  it("is safe to run twice: no second charge, no duplicate lines", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps());
    await runExtract(service, id, TENANT, deps());
    const { calls, lines, events } = await load(id);
    expect(calls).toHaveLength(1);
    expect(lines).toHaveLength(caseOf("clean-02-calder").truth!.lines.length);
    expect(events.filter((e) => e.event_type === "invoice.extracted")).toHaveLength(1);
  });

  it("refuses a job whose tenant does not own the invoice", async () => {
    const id = await waiting("clean-02-calder");
    await expect(runExtract(service, id, OTHER_TENANT, deps())).rejects.toThrow(/not found/i);
    expect((await load(id)).inv.extraction).toBeNull();
  });
});

describe("the spending limit", () => {
  it("stops before any call, leaves the invoice waiting, and records nothing", async () => {
    const id = await waiting("clean-02-calder");
    await expect(runExtract(service, id, TENANT, deps({}, new RunSpendGuard(0.0001)))).rejects.toBeInstanceOf(SpendCapError);
    const { inv, calls } = await load(id);
    expect(inv.status).toBe("extracting");
    expect(inv.extraction).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("when the retry is blocked, keeps the first (paid) reading and sends the invoice to review", async () => {
    // Review Tier 2 (T2.11): before, the job waited and the first read was paid for again on every retry.
    const id = await waiting("clean-02-calder");
    const misread: FixtureOptions["transform"] = (c, raw) => (c.model === "claude-haiku-5-5" ? { ...raw, gross: Number(raw.gross) + 10 } : raw);
    await runExtract(service, id, TENANT, deps({ transform: misread }, new RunSpendGuard(0.02)));
    const { inv, calls } = await load(id);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe("claude-haiku-5-5");
    expect(inv.status).toBe("needs_review"); // the reading has problems, so a person reviews it
  });
});

describe("configuration", () => {
  it("refuses fixture mode in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => defaultExtractDeps(service)).toThrow(AiConfigError);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses live mode without a spending limit and names the variable, not any value", () => {
    vi.stubEnv("AI_PROVIDER", "live");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-secret-value");
    vi.stubEnv("AI_SPEND_CAP_USD", "");
    vi.stubEnv("USD_GBP_RATE", "0.79");
    try {
      defaultExtractDeps(service);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(AiConfigError);
      expect(String((e as Error).message)).toContain("AI_SPEND_CAP_USD");
      expect(String((e as Error).message)).not.toContain("sk-test-secret-value");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("through the queue", () => {
  it("takes an upload from intake to extracted fields using the worker, with no model call in fixture mode", async () => {
    // A brand-new tenant every run: the generated file is identical each time, so in a reused tenant intake
    // would rightly flag it as a duplicate of an earlier run's upload and never extract it.
    const QUEUE_TENANT = randomUUID();
    expect((await service.from("tenants").insert({ id: QUEUE_TENANT, name: "Queue Test Ltd", slug: `int-queue-${QUEUE_TENANT.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: QUEUE_TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    const id = randomUUID();
    const bytes = new Uint8Array(readFileSync(join(dir, caseOf("clean-09-stonebridge").file)));
    const path = invoicePath(QUEUE_TENANT, id);
    expect((await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: "application/pdf" })).error).toBeNull();
    stored.push(path);
    expect((await service.from("invoices").insert({ id, tenant_id: QUEUE_TENANT, source: "upload", status: "received", file_path: path })).error).toBeNull();
    await enqueueJob(service, { tenantId: QUEUE_TENANT, type: "invoice.intake", payload: { invoiceId: id }, idempotencyKey: `int-extract:${id}` });
    await runWorker(service, { workerId: "int-extract", budgetMs: 20_000 });

    const { inv, calls, events } = await load(id);
    expect(inv.extraction).not.toBeNull();
    expect(inv.status).toBe("needs_review");
    expect(inv.supplier_name_raw).toBe(caseOf("clean-09-stonebridge").truth!.supplier_name);
    expect(inv.page_count).toBe(1);
    expect(calls).toHaveLength(0); // fixture mode records no cost
    expect(events.map((e) => e.event_type)).toEqual(expect.arrayContaining(["invoice.received", "invoice.extracted", "invoice.checked"]));
    // The fresh tenant has no suppliers in Xero: the checks stage runs and leaves it for review as a new supplier.
    expect(inv.checked_at).not.toBeNull();
    expect(inv.checks.results.find((r: { check: string }) => r.check === "supplier")).toMatchObject({ result: "warn", label: "New supplier" });
    const { data: jobs } = await service.from("jobs").select("type, status").eq("tenant_id", QUEUE_TENANT).in("idempotency_key", [`int-extract:${id}`, `invoice.extract:${id}`, `invoice.check:${id}`]);
    expect(jobs!.map((j) => `${j.type}:${j.status}`).sort()).toEqual(["invoice.check:succeeded", "invoice.extract:succeeded", "invoice.intake:succeeded"]);
  });
});
