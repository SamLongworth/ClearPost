/*
  Integration tests for the Day 3 review fixes that need the LOCAL database: no paid re-reads (H1),
  atomic spending reservations with global and per-tenant limits (H3, M8), recorded estimates (H2),
  provider rejections (M5), no assumed currency (H6), bank details kept out of readable text (M2),
  VAT-inclusive lines (M7) and the upload rate limit (H3). FIXTURE mode only: nothing is sent to a model.
*/
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAll } from "../../evals/generator/generate";
import type { Case } from "../../evals/generator/types";
import { AiRequestError, AiTransientError, SpendCapError } from "@/lib/ai/errors";
import { createFixtureProvider, loadFixtureIndex } from "@/lib/ai/fixture";
import type { FixtureOptions } from "@/lib/ai/fixture";
import { estimateCallUsd } from "@/lib/ai/pricing";
import type { ExtractionProvider } from "@/lib/ai/provider";
import { REDACTED } from "@/lib/ai/redact";
import { NoSpendGuard, RunSpendGuard } from "@/lib/ai/spend";
import type { SpendGuard } from "@/lib/ai/spend";
import { parseKeyring } from "@/lib/crypto/secretBox";
import { sha256Hex } from "@/lib/intake/hash";
import { checkUploadRate, recentUploads } from "@/lib/intake/rateLimit";
import { STUCK_EXTRACTION_REASON, handleStuckExtractions } from "@/lib/jobs/queue";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { MAX_PAID_CALLS_PER_INVOICE, runExtract } from "@/modules/ap/pipeline/extract";
import type { ExtractJobDeps } from "@/modules/ap/pipeline/extract";
import { createLedgerGuard } from "@/modules/ap/pipeline/spendLedger";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");

const TENANT = "00000000-0000-4000-8000-0000000000e1";
const SPEND_TENANT = "00000000-0000-4000-8000-0000000000e2";
const SPEND_TENANT_2 = "00000000-0000-4000-8000-0000000000e3";
const service = createClient(url, serviceKey, { auth: { persistSession: false } });
const keyring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
const bankHashKey = randomBytes(32);
const stored: string[] = [];
let dir = "";
let cases: Case[] = [];

const usage = (c: { model: string }) =>
  c.model === "claude-haiku-5-5"
    ? { inputTokens: 4000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 }
    : { inputTokens: 4200, outputTokens: 1100, cacheReadTokens: 0, cacheWriteTokens: 0 };

const fixture = (options: FixtureOptions = {}) => createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json")), { usage, ...options });

function deps(provider: ExtractionProvider = fixture(), guard: SpendGuard = new RunSpendGuard(10)): ExtractJobDeps {
  return { provider, guardFor: () => guard, bankHashKey, keyring, usdGbpRate: 0.8, now: () => new Date("2026-12-01T12:00:00Z") };
}

/** A provider that must never be called. */
const forbidden: ExtractionProvider = {
  name: "anthropic",
  extract: async () => {
    throw new Error("the model was called");
  },
};

const caseOf = (id: string) => cases.find((c) => c.id === id)!;

async function waiting(id: string): Promise<string> {
  const bytes = new Uint8Array(readFileSync(join(dir, caseOf(id).file)));
  const invoiceId = randomUUID();
  const path = invoicePath(TENANT, invoiceId);
  expect((await service.storage.from(INVOICE_BUCKET).upload(path, bytes, { contentType: "application/pdf" })).error).toBeNull();
  stored.push(path);
  const { error } = await service.from("invoices").insert({ id: invoiceId, tenant_id: TENANT, source: "upload", status: "extracting", file_path: path, file_sha256: sha256Hex(bytes), page_count: caseOf(id).pages });
  expect(error).toBeNull();
  return invoiceId;
}

async function load(id: string) {
  const { data: inv } = await service.from("invoices").select("*").eq("id", id).single();
  const { data: calls } = await service.from("ai_calls").select("*").eq("invoice_id", id).order("id");
  const { data: lines } = await service.from("invoice_lines").select("*").eq("invoice_id", id).order("line_no");
  const { data: events } = await service.from("invoice_events").select("event_type, detail").eq("invoice_id", id).order("id");
  return { inv: inv!, calls: calls ?? [], lines: lines ?? [], events: events ?? [] };
}

beforeAll(async () => {
  // A run that stopped part-way can leave reservations behind (they expire after 15 minutes); start clean.
  await service.from("ai_spend_reservations").delete().in("tenant_id", [TENANT, SPEND_TENANT, SPEND_TENANT_2]);
  dir = mkdtempSync(join(tmpdir(), "clearpost-review-int-"));
  cases = (await generateAll(dir)).cases;
  const { error } = await service.from("tenants").upsert(
    [
      { id: TENANT, name: "Review Fixes Ltd", slug: "int-review" },
      { id: SPEND_TENANT, name: "Spend Test Ltd", slug: "int-spend" },
      { id: SPEND_TENANT_2, name: "Spend Test Two Ltd", slug: "int-spend-2" },
    ],
    { onConflict: "id" },
  );
  if (error) throw error;
}, 120_000);

afterAll(async () => {
  if (stored.length) await service.storage.from(INVOICE_BUCKET).remove(stored);
  rmSync(dir, { recursive: true, force: true });
});

describe("H1: a failure after the paid read never pays again", () => {
  it("re-applies a checkpointed reading without calling the model", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps());
    // Simulate a crash after the checkpoint but before the lines and fields were written.
    expect((await service.from("invoice_lines").delete().eq("invoice_id", id)).error).toBeNull();
    expect((await service.from("invoices").update({ status: "extracting", supplier_name_raw: null }).eq("id", id)).error).toBeNull();
    await runExtract(service, id, TENANT, deps(forbidden));
    const { inv, calls, lines } = await load(id);
    expect(calls).toHaveLength(1); // still only the original call
    expect(inv.status).toBe("needs_review");
    expect(inv.supplier_name_raw).toBe(caseOf("clean-02-calder").truth!.supplier_name);
    expect(lines).toHaveLength(caseOf("clean-02-calder").truth!.lines.length);
  });

  it(`stops at review once an invoice has used ${MAX_PAID_CALLS_PER_INVOICE} paid calls`, async () => {
    const id = await waiting("clean-02-calder");
    const row = { tenant_id: TENANT, invoice_id: id, purpose: "extract", model: "claude-haiku-5-5", input_tokens: 1, output_tokens: 1, latency_ms: 1, cost_usd: 0.001, usd_gbp_rate: 0.8, cost_pence: 0.08, outcome: "invalid" };
    expect((await service.from("ai_calls").insert(Array.from({ length: MAX_PAID_CALLS_PER_INVOICE }, () => row))).error).toBeNull();
    await runExtract(service, id, TENANT, deps(forbidden));
    const { inv, events } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toMatch(/already been sent to the AI 4 times/);
    expect(events.some((e) => e.event_type === "invoice.extraction_failed")).toBe(true);
  });

  it("stores impossible numbers as empty and characters the database refuses are stripped, instead of failing for ever", async () => {
    const id = await waiting("clean-02-calder");
    const wild: FixtureOptions["transform"] = (_c, raw) => ({ ...raw, gross: 1e15, supplier_name: "Calder\u0000 Valley Energy", lines: [{ description: "x\u0000y", quantity: 1e12, unit_amount: 1, net: 5, vat_rate: 900 }] });
    await runExtract(service, id, TENANT, deps(fixture({ transform: wild })));
    const { inv, lines } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.gross).toBeNull();
    expect(inv.supplier_name_raw).toBe("Calder Valley Energy");
    expect(inv.extraction.meta.final_problems).toContain("out_of_range");
    expect(lines[0]).toMatchObject({ description: "xy", quantity: null, vat_rate: null });
  });

  describe("the stuck-extraction sweeper", () => {
    const later = () => new Date(Date.now() + 31 * 60_000);
    afterAll(async () => {
      // The sweep is global: remove any retry jobs it queued for other tests' leftover invoices.
      await service.from("jobs").delete().eq("type", "invoice.extract").eq("status", "queued").like("idempotency_key", "invoice.extract:%:retry:%");
    });

    it("sends an invoice whose extract job died to review, and never queues it again", async () => {
      const id = await waiting("clean-02-calder");
      expect((await service.from("jobs").insert({ tenant_id: TENANT, type: "invoice.extract", payload: { invoiceId: id }, status: "dead", idempotency_key: `invoice.extract:${id}` })).error).toBeNull();
      await handleStuckExtractions(service, later());
      const { inv, events } = await load(id);
      expect(inv.status).toBe("needs_review");
      expect(inv.error).toBe(STUCK_EXTRACTION_REASON);
      expect(events.map((e) => e.event_type)).toContain("invoice.extraction_failed");
      const { data: jobs } = await service.from("jobs").select("status").eq("payload->>invoiceId", id);
      expect(jobs!.map((j) => j.status)).toEqual(["dead"]);
    });

    it("queues again an invoice whose job vanished", async () => {
      const id = await waiting("clean-02-calder");
      await handleStuckExtractions(service, later());
      const { data: jobs } = await service.from("jobs").select("status, type").eq("payload->>invoiceId", id);
      expect(jobs).toEqual([{ status: "queued", type: "invoice.extract" }]);
    });

    it("leaves an invoice alone while its job is still queued", async () => {
      const id = await waiting("clean-02-calder");
      expect((await service.from("jobs").insert({ tenant_id: TENANT, type: "invoice.extract", payload: { invoiceId: id }, status: "queued", idempotency_key: `invoice.extract:${id}`, run_after: later().toISOString() })).error).toBeNull();
      await handleStuckExtractions(service, later());
      const { data: jobs } = await service.from("jobs").select("status").eq("payload->>invoiceId", id);
      expect(jobs).toHaveLength(1);
      expect((await load(id)).inv.status).toBe("extracting");
      await service.from("jobs").delete().eq("payload->>invoiceId", id);
    });
  });
});

describe("H2 and M5: provider failures", () => {
  const failing = (err: Error): ExtractionProvider => ({ name: "anthropic", extract: async () => Promise.reject(err) });

  it("records an attempt that got no reply at its worst-case cost, marked as an estimate", async () => {
    const id = await waiting("clean-02-calder");
    await expect(runExtract(service, id, TENANT, deps(failing(new AiTransientError("timeout", true))))).rejects.toBeInstanceOf(AiTransientError);
    const { inv, calls } = await load(id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ outcome: "error", cost_is_estimate: true, input_tokens: 0, response_model: null, stop_reason: null });
    expect(Number(calls[0].cost_usd)).toBeCloseTo(estimateCallUsd("claude-haiku-5-5", { pages: 1, isImage: false }), 5);
    expect(inv.status).toBe("extracting"); // the job is retried
  });

  it("sends a file the provider will not accept to review instead of retrying", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps(failing(new AiRequestError(413, "reading a document"))));
    const { inv, calls, events } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.error).toMatch(/could not accept this file/);
    expect(calls).toHaveLength(0);
    expect(events.find((e) => e.event_type === "invoice.extraction_failed")!.detail).toMatchObject({ provider_status: 413 });
  });

  it("rethrows other rejections (bad key) so the job dies, recording nothing", async () => {
    const id = await waiting("clean-02-calder");
    await expect(runExtract(service, id, TENANT, deps(failing(new AiRequestError(401, "reading a document"))))).rejects.toBeInstanceOf(AiRequestError);
    expect((await load(id)).calls).toHaveLength(0);
  });
});

describe("H6, M2, M7: what is stored", () => {
  it("leaves the currency empty when it was not printed, never GBP by default", async () => {
    const id = await waiting("clean-02-calder");
    await runExtract(service, id, TENANT, deps(fixture({ transform: (_c, raw) => ({ ...raw, currency: null }) })));
    expect((await load(id)).inv.currency).toBeNull();
    // The live schema sends "" for a currency that is not printed: it must be stored empty too, never GBP.
    const blankId = await waiting("clean-02-calder");
    await runExtract(service, blankId, TENANT, deps(fixture({ transform: (_c, raw) => ({ ...raw, currency: "" }) })));
    expect((await load(blankId)).inv.currency).toBeNull();
    const { data, error } = await service.from("invoices").insert({ id: randomUUID(), tenant_id: TENANT, source: "upload", status: "received" }).select("currency").single();
    expect(error).toBeNull();
    expect(data!.currency).toBeNull();
  });

  it("removes bank details from readable text and flags them when they were not captured", async () => {
    const id = await waiting("clean-02-calder");
    const hidden: FixtureOptions["transform"] = (_c, raw) => ({ ...raw, bank: null, payment_terms: "30 days. BACS to sort code 20-45-17 account 63820419" });
    await runExtract(service, id, TENANT, deps(fixture({ transform: hidden })));
    const { inv } = await load(id);
    expect(inv.payment_terms).toContain(REDACTED);
    expect(JSON.stringify(inv)).not.toMatch(/63820419|20-45-17/);
    expect(inv.extraction.meta.final_problems).toContain("bank_in_text");
    expect(inv.extraction.bank_printed).toBe(false);
  });

  it("reads VAT-inclusive lines with one call and stores them as net plus VAT", async () => {
    const id = await waiting("clean-02-calder");
    const inclusive: FixtureOptions["transform"] = (_c, raw) => ({
      ...raw,
      net: 100, vat: 20, gross: 120,
      lines: [{ description: "Supply", quantity: 1, unit_amount: 60, net: 60, vat_rate: 20 }, { description: "Standing charge", quantity: 1, unit_amount: 60, net: 60, vat_rate: 20 }],
    });
    await runExtract(service, id, TENANT, deps(fixture({ transform: inclusive })));
    const { calls, lines, inv } = await load(id);
    expect(calls).toHaveLength(1); // no escalation
    expect(inv.extraction.meta.line_basis).toBe("vat_inclusive");
    expect(lines.map((l) => [Number(l.net), Number(l.vat)])).toEqual([[50, 10], [50, 10]]);
  });
});

describe("H3 and M8: spending limits hold under concurrency", () => {
  it("lets exactly as many parallel reservations through as the tenant limit allows", async () => {
    const guard = createLedgerGuard(service, SPEND_TENANT, { globalUsd: 1_000_000, tenantUsd: 1 });
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => guard.reserve(0.1)));
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string | null; estimateUsd: number }>[];
    const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(10);
    expect(refused.every((r) => r.reason instanceof SpendCapError && r.reason.scope === "tenant")).toBe(true);
    for (const r of ok) await guard.settle(r.value, 0); // releases
    const { count } = await service.from("ai_spend_reservations").select("id", { count: "exact", head: true }).eq("tenant_id", SPEND_TENANT);
    expect(count).toBe(0);
  });

  it("applies the global limit across tenants", async () => {
    // Read the current global total (spent plus reserved) with a reservation of nothing.
    const probe = createLedgerGuard(service, SPEND_TENANT, { globalUsd: 1_000_000, tenantUsd: 1_000_000 });
    const { data } = await service.rpc("ai_reserve_spend", { p_tenant: SPEND_TENANT, p_estimate: 0, p_global_cap: 1_000_000, p_tenant_cap: 1_000_000 });
    const baseline = Number(data![0].spent_usd);
    await probe.settle({ id: data![0].reservation_id, estimateUsd: 0 }, 0);

    const caps = { globalUsd: baseline + 0.5, tenantUsd: 1_000_000 };
    const a = createLedgerGuard(service, SPEND_TENANT, caps);
    const b = createLedgerGuard(service, SPEND_TENANT_2, caps);
    const results = await Promise.allSettled([...Array.from({ length: 6 }, () => a.reserve(0.1)), ...Array.from({ length: 6 }, () => b.reserve(0.1))]);
    const ok = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ id: string | null; estimateUsd: number }>[];
    // The global total counts a rolling 24 hours, so older calls can age out between the readings: then one
    // more reservation may fit. What must hold is that the reservations never take the total over the cap.
    const { data: after } = await service.rpc("ai_reserve_spend", { p_tenant: SPEND_TENANT, p_estimate: 0, p_global_cap: 1_000_000, p_tenant_cap: 1_000_000 });
    await probe.settle({ id: after![0].reservation_id, estimateUsd: 0 }, 0);
    expect(Number(after![0].spent_usd)).toBeLessThanOrEqual(caps.globalUsd + 1e-9);
    expect(ok.length).toBeGreaterThanOrEqual(5);
    expect(ok.length).toBeLessThan(12); // some parallel reservations were refused
    expect(results.filter((r) => r.status === "rejected").every((r) => (r as PromiseRejectedResult).reason.scope === "global")).toBe(true);
    for (const r of ok) await a.settle(r.value, 0);
  });

  it("records the calls and releases their reservations together", async () => {
    const id = await waiting("clean-02-calder");
    const guard = createLedgerGuard(service, TENANT, { globalUsd: 1_000_000, tenantUsd: 1_000 });
    await runExtract(service, id, TENANT, deps(fixture(), guard));
    const { calls } = await load(id);
    expect(calls).toHaveLength(1);
    const { count } = await service.from("ai_spend_reservations").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT);
    expect(count).toBe(0);
  });

  it("blocks a tenant that has used its limit, leaving the invoice waiting", async () => {
    const id = await waiting("clean-02-calder");
    const guard = createLedgerGuard(service, TENANT, { globalUsd: 1_000_000, tenantUsd: 0.000001 });
    await expect(runExtract(service, id, TENANT, deps(fixture(), guard))).rejects.toMatchObject({ scope: "tenant" });
    const { inv, calls } = await load(id);
    expect(inv.status).toBe("extracting");
    expect(calls).toHaveLength(0);
  });

  it("is not affected by fixture mode's guard", async () => {
    await new NoSpendGuard().reserve(1e9); // never blocks, never touches the database
  });
});

describe("H3: upload rate limit", () => {
  it("counts this user's and this tenant's uploads in the last hour and refuses past the limit", async () => {
    const user = randomUUID();
    const before = await recentUploads(service, TENANT, user);
    expect(before.user).toBe(0);
    const rows = Array.from({ length: 3 }, () => ({ tenant_id: TENANT, actor_type: "user", actor_id: user, event_type: "invoice.uploaded", detail: { summary: "Uploaded test.pdf" } }));
    expect((await service.from("invoice_events").insert(rows)).error).toBeNull();
    const after = await recentUploads(service, TENANT, user);
    expect(after.user).toBe(3);
    expect(after.tenant).toBeGreaterThanOrEqual(3);
    expect(await checkUploadRate(service, TENANT, user, 1, { perUser: 3, perTenant: 1000 })).toMatch(/per person per hour/);
    expect(await checkUploadRate(service, TENANT, randomUUID(), 1, { perUser: 3, perTenant: 1000 })).toBeNull();
    expect(await checkUploadRate(service, TENANT, randomUUID(), 1, { perUser: 3, perTenant: after.tenant })).toMatch(/per organisation per hour/);
  });
});
