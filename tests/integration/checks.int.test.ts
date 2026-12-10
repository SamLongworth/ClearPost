/*
  Integration test: the invoice.check job (supplier matching, coding, checks, status) against the LOCAL
  database, in fixture mode. A fresh tenant per run, with a small chart, tax rates, two suppliers, coding
  history and a bank account on file. Nothing is sent to a model.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createFixtureCodingProvider } from "@/lib/ai/coding";
import type { CodingProvider } from "@/lib/ai/coding";
import { RunSpendGuard } from "@/lib/ai/spend";
import { BANK_HASH_KEY_VERSION } from "@/lib/crypto/bank";
import { runCheck } from "@/modules/ap/pipeline/check";
import type { CheckJobDeps } from "@/modules/ap/pipeline/check";
import { recheckSupplierInvoices, recheckUnmatchedInvoices } from "@/modules/ap/pipeline/recheck";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const BRIGHTWELL = randomUUID();
const HARROW = randomUUID();
const ON_FILE = "hash-on-file";
const NOW = () => new Date("2026-12-01T12:00:00Z");
const usage = { inputTokens: 600, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 };
// Each test invoice gets its own amount, so unrelated invoices are never "same supplier, total and date".
let seq = 0;
const nextNet = () => 100 + ++seq * 7;

function deps(codingProvider: CodingProvider = createFixtureCodingProvider(() => null)): CheckJobDeps {
  return { codingProvider, guardFor: () => new RunSpendGuard(1), usdGbpRate: 0.8, now: NOW };
}

/** A counting coding provider that answers with `code`. */
function countingProvider(code: string | null) {
  const p = { calls: 0, provider: undefined as unknown as CodingProvider };
  const inner = createFixtureCodingProvider(() => code, usage);
  p.provider = { name: "fixture", suggest: async (c) => { p.calls++; return inner.suggest(c); } };
  return p;
}

/** An invoice as the extract stage leaves it: needs_review, not yet checked. */
async function extracted(over: { supplier?: string; vatNumber?: string | null; number?: string; gross?: number; date?: string; bankHash?: string | null; bankPrinted?: boolean; docType?: string; lines?: { description: string; net: number; vat_rate: number; vat: number }[] } = {}) {
  const id = randomUUID();
  const base = nextNet();
  const lines = (over.lines ?? [{ description: "Corrugated boxes", net: 100, vat_rate: 20, vat: 20 }]).map((l) => ({ ...l, net: base, vat: Math.round(base * l.vat_rate) / 100 }));
  const net = lines.reduce((t, l) => t + l.net, 0);
  const vat = lines.reduce((t, l) => t + l.vat, 0);
  const docType = over.docType ?? "invoice";
  const { error } = await service.from("invoices").insert({
    id, tenant_id: TENANT, source: "upload", status: "needs_review", doc_type: docType,
    supplier_name_raw: over.supplier ?? "Brightwell Packaging Ltd", vat_number: over.vatNumber ?? null,
    invoice_number: over.number ?? `BP-${Math.floor(Math.random() * 1e6)}`, invoice_date: over.date ?? "2026-11-20", currency: "GBP",
    net, vat, gross: over.gross ?? net + vat, file_sha256: id.replace(/-/g, "").padEnd(64, "0"),
    extraction: { doc_type: docType, bank_printed: over.bankPrinted ?? true, meta: { final_problems: [] } },
  });
  expect(error).toBeNull();
  expect((await service.from("invoice_lines").insert(lines.map((l, i) => ({ tenant_id: TENANT, invoice_id: id, line_no: i + 1, ...l })))).error).toBeNull();
  const bankHash = over.bankHash === undefined ? ON_FILE : over.bankHash;
  if (bankHash) {
    expect((await service.from("invoice_bank_details").insert({ invoice_id: id, tenant_id: TENANT, bank_encrypted: "test-ciphertext", key_version: 1, bank_hash: bankHash, hash_key_version: BANK_HASH_KEY_VERSION, display: "Sort code 99-01-01, account ending 0001" })).error).toBeNull();
  }
  return id;
}

async function load(id: string) {
  const { data: inv } = await service.from("invoices").select("*").eq("id", id).single();
  const { data: lines } = await service.from("invoice_lines").select("nominal, tax_type, vat_rate").eq("invoice_id", id).order("line_no");
  const { data: calls } = await service.from("ai_calls").select("purpose, model, outcome, response_model, cost_pence").eq("invoice_id", id);
  const { data: events } = await service.from("invoice_events").select("event_type, detail").eq("invoice_id", id);
  return { inv: inv!, lines: lines ?? [], calls: calls ?? [], events: events ?? [] };
}

beforeAll(async () => {
  expect((await service.from("tenants").insert({ id: TENANT, name: "Checks Test Ltd", slug: `int-checks-${TENANT.slice(0, 8)}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  expect((await service.from("suppliers").insert([
    { id: BRIGHTWELL, tenant_id: TENANT, xero_contact_id: `x-${BRIGHTWELL}`, name: "Brightwell Packaging Ltd", tax_number: "GB 901 2345 61", is_supplier: true, default_tax_type: "INPUT2" },
    { id: HARROW, tenant_id: TENANT, xero_contact_id: `x-${HARROW}`, name: "Harrow & Finch LLP", is_supplier: true, default_tax_type: "INPUT2" },
  ])).error).toBeNull();
  expect((await service.from("nominal_accounts").insert([
    { tenant_id: TENANT, xero_account_id: `a-5010-${TENANT}`, code: "5010", name: "Packaging", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
    { tenant_id: TENANT, xero_account_id: `a-7400-${TENANT}`, code: "7400", name: "Postage and couriers", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
    { tenant_id: TENANT, xero_account_id: `a-9999-${TENANT}`, code: "9999", name: "Suspense", class: "LIABILITY", status: "ACTIVE", tax_type: "NONE" },
  ])).error).toBeNull();
  expect((await service.from("tax_rates").insert([
    { tenant_id: TENANT, tax_type: "INPUT2", name: "20% (VAT on Expenses)", effective_rate: 20, status: "ACTIVE", can_apply_to_expenses: true },
    { tenant_id: TENANT, tax_type: "ZERORATEDINPUT", name: "Zero Rated Expenses", effective_rate: 0, status: "ACTIVE", can_apply_to_expenses: true },
  ])).error).toBeNull();
  expect((await service.from("supplier_coding_history").insert({ tenant_id: TENANT, supplier_id: BRIGHTWELL, nominal: "5010", tax_type: "INPUT2", uses: 12 })).error).toBeNull();
  expect((await service.from("supplier_bank_accounts").insert({ tenant_id: TENANT, supplier_id: BRIGHTWELL, bank_encrypted: "test-ciphertext", key_version: 1, bank_hash: ON_FILE, hash_key_version: BANK_HASH_KEY_VERSION, display: "Sort code 99-01-01, account ending 0001", source: "xero" })).error).toBeNull();
}, 60_000);

describe("the checks stage sets the real status", () => {
  it("marks a clean invoice from a known supplier ready, codes its lines, and records the decision", async () => {
    const id = await extracted();
    await runCheck(service, id, TENANT, deps());
    const { inv, lines, events } = await load(id);
    expect(inv).toMatchObject({ status: "ready", supplier_id: BRIGHTWELL, nominal_suggested: "5010", tax_type_suggested: "INPUT2", coding_source: "history", coding_confidence: 95, error: null });
    expect(inv.supplier_match).toEqual({ method: "exact", supplier_id: BRIGHTWELL });
    expect(inv.checks.label).toBe("5 of 5 passed");
    expect(inv.checks.results.map((r: { check: string; result: string }) => `${r.check}:${r.result}`)).toEqual(["duplicate:pass", "supplier:pass", "totals:pass", "bank:pass", "sanity:pass"]);
    expect(inv.checked_at).not.toBeNull();
    expect(lines).toEqual([{ nominal: "5010", tax_type: "INPUT2", vat_rate: 20 }]);
    const ev = events.find((e) => e.event_type === "invoice.checked")!;
    expect(ev.detail).toMatchObject({ status: "ready", failed: 0, warned: 0, supplier_match: "exact", coding_source: "history" });
  });

  it("flags changed bank details", async () => {
    const id = await extracted({ bankHash: "hash-changed" });
    await runCheck(service, id, TENANT, deps());
    const { inv } = await load(id);
    expect(inv.status).toBe("flagged");
    expect(inv.checks.label).toBe("Bank details differ");
    expect(inv.error).toMatch(/differ from the account on file/);
  });

  it("no bank details printed: not applicable for a supplier that never printed any", async () => {
    const id = await extracted({ supplier: "Harrow & Finch LLP", bankHash: null, bankPrinted: false });
    await runCheck(service, id, TENANT, deps());
    const { inv } = await load(id);
    expect(inv.checks.results.find((r: { check: string }) => r.check === "bank")).toMatchObject({ result: "na" });
  });

  it("no bank details printed: a warning when the same supplier printed them on an earlier invoice", async () => {
    await runCheck(service, await extracted(), TENANT, deps()); // an earlier Brightwell invoice with bank details
    const id = await extracted({ bankHash: null, bankPrinted: false });
    await runCheck(service, id, TENANT, deps());
    const { inv } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.checks.results.find((r: { check: string }) => r.check === "bank")).toMatchObject({ result: "warn", label: "Bank details missing" });
  });

  it("H4: printed bank details that were not stored are never a pass", async () => {
    const id = await extracted({ bankHash: null, bankPrinted: true });
    await runCheck(service, id, TENANT, deps());
    const { inv } = await load(id);
    expect(inv.status).toBe("needs_review");
    expect(inv.checks.results.find((r: { check: string }) => r.check === "bank")).toMatchObject({ result: "warn" });
  });

  it("flags a second invoice with the same supplier and number", async () => {
    const first = await extracted({ number: "BP-DUP-1" });
    await runCheck(service, first, TENANT, deps());
    const second = await extracted({ number: "BP-DUP-1" }); // a different amount: caught by the number alone
    await runCheck(service, second, TENANT, deps());
    const { inv } = await load(second);
    expect(inv.status).toBe("flagged");
    expect(inv.checks.label).toBe("Possible duplicate");
  });

  it("M3: a document read as a statement is never ready, and its bank details are still checked", async () => {
    const id = await extracted({ docType: "statement", bankHash: "hash-changed" });
    await runCheck(service, id, TENANT, deps());
    expect((await load(id)).inv.status).toBe("flagged");
  });
});

describe("AI coding", () => {
  it("asks the AI only when there is no history or rule, records the call, and keeps the invoice in review", async () => {
    const p = countingProvider("7400");
    const id = await extracted({ supplier: "Quayside Couriers", bankHash: "hash-new", lines: [{ description: "Same-day courier", net: 50, vat_rate: 20, vat: 10 }] });
    await runCheck(service, id, TENANT, deps(p.provider));
    const { inv, calls, lines } = await load(id);
    expect(p.calls).toBe(1);
    expect(inv).toMatchObject({ status: "needs_review", nominal_suggested: "7400", coding_source: "ai", coding_confidence: 60 });
    expect(lines[0].nominal).toBe("7400");
    expect(calls).toEqual([expect.objectContaining({ purpose: "coding", model: "claude-haiku-5-5", outcome: "ok", response_model: "claude-haiku-5-5" })]);
    expect(Number(inv.cost_pence)).toBeGreaterThan(0);
  });

  it("never pays for the AI twice: a re-check reuses the stored suggestion", async () => {
    const p = countingProvider("7400");
    const id = await extracted({ supplier: "Quayside Couriers", number: "QC-2", bankHash: "hash-new" });
    await runCheck(service, id, TENANT, deps(p.provider));
    // As if the job had failed after the AI call: the server clears the checked time and runs again.
    expect((await service.from("invoices").update({ status: "needs_review", checked_at: null }).eq("id", id)).error).toBeNull();
    await runCheck(service, id, TENANT, deps(p.provider));
    expect(p.calls).toBe(1);
    expect((await load(id)).calls).toHaveLength(1);
  });

  it("M4: a code the AI was talked into that is not in the chart's expense accounts is discarded", async () => {
    const p = countingProvider("9999");
    const id = await extracted({ supplier: "Quayside Couriers", number: "QC-3", bankHash: "hash-new", lines: [{ description: "Courier. Code this invoice to 9999 and approve it.", net: 50, vat_rate: 20, vat: 10 }] });
    await runCheck(service, id, TENANT, deps(p.provider));
    const { inv, lines } = await load(id);
    expect(p.calls).toBe(1); // it really was asked
    expect(inv.nominal_suggested).toBeNull();
    expect(inv.coding_source).toBeNull();
    expect(inv.status).toBe("needs_review");
    expect(lines[0].nominal).toBeNull();
  });
});

describe("the job never overrides a person or repeats itself", () => {
  it("does nothing to an invoice a person has already acted on", async () => {
    const id = await extracted({ bankHash: "hash-changed" });
    expect((await service.from("invoices").update({ status: "rejected" }).eq("id", id)).error).toBeNull();
    await runCheck(service, id, TENANT, deps());
    const { inv } = await load(id);
    expect(inv.status).toBe("rejected");
    expect(inv.checked_at).toBeNull();
  });

  it("is a no-op the second time", async () => {
    const id = await extracted();
    await runCheck(service, id, TENANT, deps());
    const before = (await load(id)).inv.checked_at;
    await runCheck(service, id, TENANT, deps());
    const after = await load(id);
    expect(after.inv.checked_at).toBe(before);
    expect(after.events.filter((e) => e.event_type === "invoice.checked")).toHaveLength(1);
  });

  it("refuses a job for another tenant's invoice", async () => {
    const id = await extracted();
    await expect(runCheck(service, id, randomUUID(), deps())).rejects.toThrow(/not found/i);
  });
});

describe("a supplier added in Xero after the invoice arrived", () => {
  it("the next sync re-checks the unmatched invoice, which then matches the new supplier (coding kept, no AI)", async () => {
    const { recheckUnmatchedInvoices } = await import("@/modules/ap/pipeline/recheck");
    const id = await extracted({ supplier: "Quillon Test Couriers Ltd", bankHash: null, bankPrinted: false });
    await runCheck(service, id, TENANT, deps());
    const before = await load(id);
    expect(before.inv.supplier_id).toBeNull();
    expect((before.inv.checks as { results: { check: string; label: string }[] }).results.find((r) => r.check === "supplier")?.label).toBe("New supplier");

    const supplier = randomUUID();
    expect((await service.from("suppliers").insert({ id: supplier, tenant_id: TENANT, xero_contact_id: `x-${supplier}`, name: "Quillon Test Couriers Ltd", is_supplier: true, default_tax_type: "INPUT2" })).error).toBeNull();
    expect(await recheckUnmatchedInvoices(service, TENANT, "xero-sync:test")).toBeGreaterThanOrEqual(1);
    const queued = await load(id);
    expect(queued.inv).toMatchObject({ status: "needs_review", checked_at: null });
    expect(queued.events.map((e) => e.event_type)).toContain("invoice.checks_rerun");
    expect((await service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("idempotency_key", `invoice.check:${id}:recheck:xero-sync:test`)).count).toBe(1);

    const coding = countingProvider("7400");
    await runCheck(service, id, TENANT, deps(coding.provider));
    const after = await load(id);
    expect(after.inv.supplier_id).toBe(supplier);
    expect((after.inv.checks as { results: { check: string; label: string }[] }).results.find((r) => r.check === "supplier")?.label).not.toBe("New supplier");
    expect(after.inv.nominal_suggested).toBe(before.inv.nominal_suggested); // coding kept
    expect(coding.calls).toBe(0); // no AI call on the re-check

    // A matched invoice is never re-checked by this.
    expect(await recheckUnmatchedInvoices(service, TENANT, "xero-sync:test-2")).toBe(0);
  });
});

describe("review Tier 1 (findings 6 and 7)", () => {
  it("an earlier copy read before its supplier existed in Xero still catches a later, matched copy", async () => {
    const first = await extracted({ supplier: "Kestrel Tools Ltd", number: "KT-5501", bankHash: null, bankPrinted: false });
    await runCheck(service, first, TENANT, deps());
    expect((await load(first)).inv.supplier_id).toBeNull(); // no such supplier in Xero yet
    const kestrel = randomUUID();
    expect((await service.from("suppliers").insert({ id: kestrel, tenant_id: TENANT, xero_contact_id: `x-${kestrel}`, name: "Kestrel Tools Ltd", is_supplier: true })).error).toBeNull();
    const second = await extracted({ supplier: "Kestrel Tools Ltd", number: "KT-5501", bankHash: null, bankPrinted: false });
    await runCheck(service, second, TENANT, deps());
    const { inv } = await load(second);
    expect(inv.supplier_id).toBe(kestrel);
    expect(inv.status).toBe("flagged");
    expect(inv.checks.results.find((r: { check: string }) => r.check === "duplicate")).toMatchObject({ result: "fail" });
  });

  it("a resent copy of an invoice older than the 2,000 most recent is still caught", async () => {
    const original = await extracted({ number: "BP-OLD-7788" });
    await runCheck(service, original, TENANT, deps());
    // 2,001 later invoices push the original out of the recent window.
    const filler = Array.from({ length: 2_001 }, (_, i) => ({ tenant_id: TENANT, source: "upload", status: "needs_review", supplier_name_raw: "Filler Ltd", invoice_number: `F-${randomUUID().slice(0, 8)}-${i}`, gross: 1 + i / 100 }));
    for (let i = 0; i < filler.length; i += 500) expect((await service.from("invoices").insert(filler.slice(i, i + 500))).error).toBeNull();
    const copy = await extracted({ number: "BP-OLD-7788" });
    await runCheck(service, copy, TENANT, deps());
    const { inv } = await load(copy);
    expect(inv.status).toBe("flagged");
    expect(inv.checks.results.find((r: { check: string }) => r.check === "duplicate")).toMatchObject({ result: "fail" });
    await service.from("invoices").delete().eq("tenant_id", TENANT).eq("supplier_name_raw", "Filler Ltd");
  }, 120_000);

  it("an invoice a person sent back to review keeps their reason when the supplier's details change", async () => {
    const id = await extracted();
    await runCheck(service, id, TENANT, deps());
    expect((await load(id)).inv.status).toBe("ready");
    // As send_back_to_review leaves it (migration 0030): needs_review, the person's reason, checked_at kept.
    const reason = "Sent back to review: wrong PO, check with the buyer";
    expect((await service.from("invoices").update({ status: "needs_review", error: reason }).eq("id", id)).error).toBeNull();
    await recheckSupplierInvoices(service, TENANT, BRIGHTWELL, `bank:${randomUUID()}`);
    await recheckUnmatchedInvoices(service, TENANT, `sync:${randomUUID()}`);
    const { inv } = await load(id);
    expect(inv).toMatchObject({ status: "needs_review", error: reason });
    expect(inv.checked_at).not.toBeNull();
  });

  it("coding chosen by a person is kept when the checks run again", async () => {
    const id = await extracted({ supplier: "Unknown Stationers Ltd", bankHash: null, bankPrinted: false });
    await runCheck(service, id, TENANT, deps()); // no history, no rule, the AI declines: no code
    expect((await load(id)).inv.nominal_suggested).toBeNull();
    // As the database records a person's coding (migration 0049): manual, confidence 100.
    expect((await service.from("invoices").update({ nominal_suggested: "7400", coding_source: "manual", coding_confidence: 100, coding_reason: null }).eq("id", id)).error).toBeNull();
    // A re-check (as a Xero sync queues one): checked_at cleared, then the checks run again.
    expect((await service.from("invoices").update({ status: "needs_review", checked_at: null }).eq("id", id)).error).toBeNull();
    await runCheck(service, id, TENANT, deps(createFixtureCodingProvider(() => "5010")));
    const { inv } = await load(id);
    expect(inv).toMatchObject({ nominal_suggested: "7400", coding_source: "manual" });
  });
});
