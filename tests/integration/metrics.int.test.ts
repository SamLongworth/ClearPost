/*
  Integration test: the metrics reads against the LOCAL database. One tenant, December 2026, with rows just
  outside the month on both sides and another tenant's rows, which must not count.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadMetrics } from "@/modules/ap/metrics";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const T = randomUUID();
const OTHER = randomUUID();
const START = new Date("2026-12-01T00:00:00Z");
const END = new Date("2027-01-01T00:00:00Z");
const IN = "2026-12-10T10:00:00Z";
const BEFORE = "2026-11-30T10:00:00Z";
const AFTER = "2027-01-02T10:00:00Z";

async function inv(tenant: string, received: string) {
  const id = randomUUID();
  expect((await service.from("invoices").insert({ id, tenant_id: tenant, source: "upload", status: "needs_review", received_at: received })).error).toBeNull();
  return id;
}
async function ev(tenant: string, invoiceId: string, type: string, at: string, detail: Record<string, unknown> = {}) {
  expect((await service.from("invoice_events").insert({ tenant_id: tenant, invoice_id: invoiceId, actor_type: "system", event_type: type, created_at: at, detail })).error).toBeNull();
}
async function ai(tenant: string, invoiceId: string, pence: number, at: string) {
  expect((await service.from("ai_calls").insert({ tenant_id: tenant, invoice_id: invoiceId, purpose: "extract", model: "test", input_tokens: 1, output_tokens: 1, latency_ms: 1, cost_usd: 0.01, usd_gbp_rate: 0.8, cost_pence: pence, outcome: "ok", created_at: at })).error).toBeNull();
}

beforeAll(async () => {
  for (const [id, slug] of [[T, "int-metrics"], [OTHER, "int-metrics-other"]]) {
    expect((await service.from("tenants").insert({ id, name: slug, slug: `${slug}-${id.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: id, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  }
  const a = await inv(T, IN); // first check ready, posted, AI 2p
  const b = await inv(T, IN); // first check needs review then ready on a re-run; AI 1p twice
  const c = await inv(T, BEFORE); // first checked last month (not counted), posting failed this month
  const d = await inv(T, AFTER); // received next month; read failed next month
  await ev(T, a, "invoice.checked", IN, { status: "ready" });
  await ev(T, a, "invoice.posted_to_xero", IN);
  await ev(T, b, "invoice.checked", "2026-12-10T10:00:00Z", { status: "needs_review" });
  await ev(T, b, "invoice.checked", "2026-12-11T10:00:00Z", { status: "ready" });
  await ev(T, c, "invoice.checked", BEFORE, { status: "flagged" });
  await ev(T, c, "invoice.checked", IN, { status: "ready" });
  await ev(T, c, "invoice.posting_failed", IN);
  await ev(T, c, "invoice.extraction_failed", BEFORE);
  await ev(T, d, "invoice.extraction_failed", AFTER);
  await ai(T, a, 2, IN);
  await ai(T, b, 1, IN);
  await ai(T, b, 1, IN);
  await ai(T, c, 50, BEFORE);
  expect((await service.from("jobs").insert([
    { tenant_id: T, type: "invoice.post", status: "dead", finished_at: IN },
    { tenant_id: T, type: "invoice.post", status: "dead", finished_at: BEFORE },
  ])).error).toBeNull();
  // Another tenant's activity in the same month never counts.
  const o = await inv(OTHER, IN);
  await ev(OTHER, o, "invoice.checked", IN, { status: "flagged" });
  await ev(OTHER, o, "invoice.posting_failed", IN);
  await ai(OTHER, o, 99, IN);
  expect((await service.from("jobs").insert({ tenant_id: OTHER, type: "invoice.post", status: "dead", finished_at: IN })).error).toBeNull();
}, 60_000);

describe("loadMetrics", () => {
  it("counts this tenant's December only", async () => {
    expect(await loadMetrics(service, T, START, END)).toEqual({
      received: 2,
      posted: 1,
      firstChecked: 2,
      autoReady: 1,
      autoReadyRate: 0.5,
      postingFailed: 1,
      extractionFailed: 0,
      deadJobs: 1,
      aiCostPence: 4,
      aiInvoices: 2,
      aiCostPerInvoicePence: 2,
    });
  });
});
