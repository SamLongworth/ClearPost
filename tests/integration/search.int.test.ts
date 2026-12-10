/*
  Integration test: finding invoices by supplier name or invoice number, against the LOCAL database. Every
  status and date is searched; another tenant's invoices never appear; the text is taken literally.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { containsPattern, normaliseQuery, searchInvoices } from "@/modules/ap/search";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const T = randomUUID();
const OTHER = randomUUID();
const COLS = "id, received_at, supplier_name_raw, invoice_number, status";
type Row = { id: string; received_at: string; supplier_name_raw: string | null; invoice_number: string | null; status: string };

async function inv(tenant: string, supplier: string | null, number: string | null, status: string, received: string) {
  const id = randomUUID();
  expect((await service.from("invoices").insert({ id, tenant_id: tenant, source: "upload", status, supplier_name_raw: supplier, invoice_number: number, received_at: received })).error).toBeNull();
  return id;
}

const ids: Record<string, string> = {};
beforeAll(async () => {
  for (const [id, slug] of [[T, "int-search"], [OTHER, "int-search-other"]]) {
    expect((await service.from("tenants").insert({ id, name: slug, slug: `${slug}-${id.slice(0, 8)}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: id, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  }
  ids.posted = await inv(T, "Brightwell Packaging Ltd", "BP-1001", "posted", "2026-01-10T09:00:00Z"); // months ago
  ids.rejected = await inv(T, "Brightwell Packaging Ltd", "BP-1002", "rejected", "2026-06-01T09:00:00Z");
  ids.open = await inv(T, "brightwell packaging ltd", "BP-1003", "needs_review", "2026-12-01T09:00:00Z");
  ids.calder = await inv(T, "Calder Valley Energy", "CVE-77", "ready", "2026-12-02T09:00:00Z");
  ids.percent = await inv(T, "Fifty % Off Supplies", "PC-50%", "ready", "2026-12-03T09:00:00Z");
  ids.underscore = await inv(T, "Under_score Ltd", "US_1", "ready", "2026-12-03T10:00:00Z");
  ids.both = await inv(T, "BP Holdings", "BP-9", "ready", "2026-12-04T09:00:00Z"); // matches "BP" by name AND number
  ids.unread = await inv(T, null, null, "failed", "2026-12-05T09:00:00Z");
  ids.otherTenant = await inv(OTHER, "Brightwell Packaging Ltd", "BP-1001", "ready", "2026-12-06T09:00:00Z");
}, 60_000);

describe("normaliseQuery and containsPattern", () => {
  it("tidies the text and refuses empty searches", () => {
    expect(normaliseQuery("  Brightwell   Packaging ")).toBe("Brightwell Packaging");
    expect(normaliseQuery("   ")).toBeNull();
    expect(normaliseQuery(undefined)).toBeNull();
    expect(normaliseQuery(["a"])).toBeNull();
    expect(normaliseQuery("x".repeat(150))).toHaveLength(100);
  });

  it("takes % _ and \\ literally", () => {
    expect(containsPattern("50%")).toBe("%50\\%%");
    expect(containsPattern("US_1")).toBe("%US\\_1%");
    expect(containsPattern("a\\b")).toBe("%a\\\\b%");
  });
});

describe("searchInvoices", () => {
  const find = async (q: string) => (await searchInvoices<Row>(service, T, q, COLS)).rows.map((r) => r.id);

  it("finds every invoice from a supplier, any status and any date, case-insensitively, newest first", async () => {
    expect(await find("brightwell")).toEqual([ids.open, ids.rejected, ids.posted]);
    expect(await find("PACKAGING LTD")).toEqual([ids.open, ids.rejected, ids.posted]);
  });

  it("finds by invoice number, whole or partial", async () => {
    expect(await find("BP-1002")).toEqual([ids.rejected]);
    expect(await find("cve")).toEqual([ids.calder]);
  });

  it("lists an invoice matching by both name and number once", async () => {
    const rows = await find("BP");
    expect(rows.filter((id) => id === ids.both)).toHaveLength(1);
    expect(rows).toEqual(expect.arrayContaining([ids.both, ids.open, ids.rejected, ids.posted]));
  });

  it("never shows another organisation's invoices", async () => {
    expect(await find("BP-1001")).toEqual([ids.posted]);
  });

  it("treats wildcard characters as plain text", async () => {
    expect(await find("50%")).toEqual([ids.percent]);
    expect(await find("%")).toEqual([ids.percent]); // only the one that contains a %
    expect(await find("US_1")).toEqual([ids.underscore]); // _ is not "any character"
    // As a wildcard, "U_" would match the "US" in US_1; taken literally it occurs nowhere.
    expect(await find("U_")).toEqual([]);
  });

  it("finds nothing for text nobody has", async () => {
    expect(await find("Nonexistent Supplier Co")).toEqual([]);
  });
});
