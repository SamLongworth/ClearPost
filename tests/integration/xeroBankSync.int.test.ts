/*
  Integration test: suppliers' bank details from Xero (lib/xero/bankSync.ts), the ranking and warnings in the
  bank check, keeping earlier accounts, and re-checking open invoices, against the LOCAL database with real
  encryption and hashing under test keys. Every bank value here is synthetic.
*/
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createFixtureCodingProvider } from "@/lib/ai/coding";
import { RunSpendGuard } from "@/lib/ai/spend";
import { BANK_HASH_KEY_VERSION, hashBank, normaliseBank, type BankInput } from "@/lib/crypto/bank";
import { open, parseKeyring, seal } from "@/lib/crypto/secretBox";
import { parseXeroBankDetails } from "@/lib/xero/bankDetails";
import { applyXeroBankDetails } from "@/lib/xero/bankSync";
import { invoiceBankAad, runBankVerify, supplierBankAad } from "@/modules/ap/pipeline/bankVerify";
import { runCheck } from "@/modules/ap/pipeline/check";
import type { CheckJobDeps } from "@/modules/ap/pipeline/check";
import { recheckSupplierInvoices } from "@/modules/ap/pipeline/recheck";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const keyring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
const hashKey = randomBytes(32);
const crypto = { keyring, hashKey };
let ADMIN: string;
let seq = 0;

// Synthetic accounts (sort code 99-xx-xx is never a real UK bank).
const ACC_A = "99-10-01 11111111";
const ACC_B = "99-10-02 22222222";
const ACC_C = "99-10-03 33333333";
const uk = (text: string): BankInput => {
  const [sort, acc] = text.split(" ");
  return { sort_code: sort, account_number: acc, iban: null };
};
const hashOf = (text: string) => hashBank(normaliseBank(uk(text))!.key, hashKey);

function checkDeps(now = new Date("2026-12-02T12:00:00Z")): CheckJobDeps {
  return { codingProvider: createFixtureCodingProvider(() => null), guardFor: () => new RunSpendGuard(1), usdGbpRate: 0.8, now: () => now };
}

async function supplier(name: string): Promise<{ id: string; contact: string }> {
  const id = randomUUID();
  const contact = randomUUID();
  expect((await service.from("suppliers").insert({ id, tenant_id: TENANT, xero_contact_id: contact, name, is_supplier: true, default_tax_type: "INPUT2" })).error).toBeNull();
  expect((await service.from("supplier_coding_history").insert({ tenant_id: TENANT, supplier_id: id, nominal: "5010", tax_type: "INPUT2", uses: 12 })).error).toBeNull();
  return { id, contact };
}

const sync = (contact: string, text: unknown, at = new Date("2026-12-02T12:00:00Z")) =>
  applyXeroBankDetails(service, TENANT, [{ xeroContactId: contact, bank: parseXeroBankDetails(text) }], crypto, at);

/** An extracted invoice from the supplier printing `bankText`, then checked. */
async function invoice(name: string, bankText: string | null, now?: Date): Promise<string> {
  const id = randomUUID();
  const net = 300 + ++seq * 13;
  expect((await service.from("invoices").insert({
    id, tenant_id: TENANT, source: "upload", status: "needs_review", doc_type: "invoice", supplier_name_raw: name,
    invoice_number: `XB-${seq}-${id.slice(0, 6)}`, invoice_date: "2026-11-20", currency: "GBP", net, vat: net * 0.2, gross: net * 1.2,
    file_sha256: id.replace(/-/g, "").padEnd(64, "0"), extraction: { doc_type: "invoice", bank_printed: bankText !== null, meta: { final_problems: [] } },
  })).error).toBeNull();
  expect((await service.from("invoice_lines").insert({ tenant_id: TENANT, invoice_id: id, line_no: 1, description: "Goods", net, vat_rate: 20, vat: net * 0.2 })).error).toBeNull();
  if (bankText) {
    const input = uk(bankText);
    const n = normaliseBank(input)!;
    const sealed = seal(JSON.stringify(input), invoiceBankAad(TENANT, id), keyring);
    expect((await service.from("invoice_bank_details").insert({ invoice_id: id, tenant_id: TENANT, bank_encrypted: sealed.ciphertext, key_version: sealed.keyVersion, bank_hash: hashBank(n.key, hashKey), hash_key_version: BANK_HASH_KEY_VERSION, display: n.display })).error).toBeNull();
  }
  await runCheck(service, id, TENANT, checkDeps(now));
  return id;
}

async function bankResult(id: string) {
  const { data } = await service.from("invoices").select("status, checks").eq("id", id).single();
  const bank = (data!.checks?.results ?? []).find((r: { check: string }) => r.check === "bank");
  return { status: data!.status as string, result: bank?.result as string, label: bank?.label as string, reason: bank?.reason as string };
}

async function accounts(supplierId: string) {
  const { data } = await service.from("supplier_bank_accounts").select("id, bank_hash, bank_encrypted, key_version, status, source, xero_changed_at, change_acknowledged_at, display, verified_by").eq("supplier_id", supplierId).order("created_at");
  return data ?? [];
}

async function events(type: string) {
  const { data } = await service.from("invoice_events").select("detail").eq("tenant_id", TENANT).eq("event_type", type).order("id");
  return (data ?? []).map((e) => e.detail as Record<string, unknown>);
}

beforeAll(async () => {
  const { data: user } = await service.auth.admin.createUser({ email: `xb-admin-${TENANT.slice(0, 8)}@example.test`, email_confirm: true });
  ADMIN = user.user!.id;
  expect((await service.from("tenants").insert({ id: TENANT, name: "Xero Bank Test Ltd", slug: `int-xbank-${TENANT.slice(0, 8)}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  expect((await service.from("memberships").insert({ user_id: ADMIN, tenant_id: TENANT, role: "admin" })).error).toBeNull();
  expect((await service.from("nominal_accounts").insert({ tenant_id: TENANT, xero_account_id: `a-5010-${TENANT}`, code: "5010", name: "Packaging", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" })).error).toBeNull();
  expect((await service.from("tax_rates").insert({ tenant_id: TENANT, tax_type: "INPUT2", name: "20% (VAT on Expenses)", effective_rate: 20, status: "ACTIVE", can_apply_to_expenses: true })).error).toBeNull();
}, 60_000);

describe("bank details from Xero", () => {
  it("first sync is a baseline: stored encrypted, hashed and masked as source xero, no change event", async () => {
    const s = await supplier("Alder Packaging Ltd");
    expect((await sync(s.contact, ACC_A)).changed).toBe(1);
    const [row] = await accounts(s.id);
    expect(row).toMatchObject({ source: "xero", status: "unverified", xero_changed_at: null, display: "Sort code 99-10-01, account ending 1111", bank_hash: hashOf(ACC_A) });
    expect(JSON.parse(open({ ciphertext: row.bank_encrypted, keyVersion: row.key_version }, supplierBankAad(TENANT, s.id), keyring))).toEqual({ sort_code: "991001", account_number: "11111111", iban: null });
    expect(row.bank_encrypted).not.toContain("11111111");
    expect((await events("xero.bank_details_changed")).filter((d) => d.supplier_id === s.id)).toEqual([]);
    const { data: sup } = await service.from("suppliers").select("xero_bank_seen_at, xero_bank_unreadable").eq("id", s.id).single();
    expect(sup).toMatchObject({ xero_bank_unreadable: false });
    expect(sup!.xero_bank_seen_at).not.toBeNull();
    // The same details again change nothing.
    expect((await sync(s.contact, ACC_A)).changed).toBe(0);
  });

  it("an invoice matching Xero's details passes; a mismatch flags", async () => {
    const s = await supplier("Birch Paper Ltd");
    await sync(s.contact, ACC_A);
    expect(await bankResult(await invoice("Birch Paper Ltd", ACC_A))).toMatchObject({ result: "pass", status: "ready" });
    expect(await bankResult(await invoice("Birch Paper Ltd", ACC_B))).toMatchObject({ result: "fail", status: "flagged", label: "Bank details differ" });
  });

  it("a mismatch after a sync: details change in Xero, an invoice with the old details now flags", async () => {
    const s = await supplier("Cedar Fixings Ltd");
    await sync(s.contact, ACC_A, new Date("2026-12-01T09:00:00Z"));
    const before = await invoice("Cedar Fixings Ltd", ACC_A);
    expect(await bankResult(before)).toMatchObject({ result: "pass" });

    await sync(s.contact, ACC_B, new Date("2026-12-02T09:00:00Z"));
    // The open invoice is checked again (the queued supplier.bank_recheck job, run here directly).
    expect(await recheckSupplierInvoices(service, TENANT, s.id, "test-sync")).toBe(1);
    expect((await service.from("invoices").select("status, checked_at").eq("id", before).single()).data).toMatchObject({ status: "needs_review", checked_at: null });
    await runCheck(service, before, TENANT, checkDeps());
    expect(await bankResult(before)).toMatchObject({ result: "fail", status: "flagged" });
    expect((await events("invoice.checks_rerun")).length).toBeGreaterThan(0);
  });

  it("a change between syncs is audited, and invoices matching the new details warn until acknowledged", async () => {
    const s = await supplier("Damson Logistics Ltd");
    await sync(s.contact, ACC_A, new Date("2026-12-01T09:00:00Z"));
    await sync(s.contact, ACC_B, new Date("2026-12-02T09:00:00Z"));
    const rows = await accounts(s.id);
    expect(rows.find((r) => r.bank_hash === hashOf(ACC_A))!.status).toBe("superseded");
    const fresh = rows.find((r) => r.bank_hash === hashOf(ACC_B))!;
    expect(fresh).toMatchObject({ source: "xero", status: "unverified", change_acknowledged_at: null });
    expect(fresh.xero_changed_at).not.toBeNull();
    const ev = (await events("xero.bank_details_changed")).find((d) => d.supplier_id === s.id)!;
    expect(ev).toMatchObject({ change: "changed", display: "Sort code 99-10-02, account ending 2222" });
    expect(String(ev.summary)).toMatch(/^Bank details for Damson Logistics Ltd in Xero changed to Sort code 99-10-02, account ending 2222$/);
    expect(JSON.stringify(ev)).not.toMatch(/22222222|11111111/);

    const id = await invoice("Damson Logistics Ltd", ACC_B);
    const warned = await bankResult(id);
    expect(warned).toMatchObject({ result: "warn", label: "Bank details changed in Xero", status: "needs_review" });
    expect(warned.reason).toMatch(/changed there on 2026-12-02.*after 2026-12-09/);

    // An admin acknowledges (acknowledge_xero_bank_change, covered by database test 170), then the re-check passes.
    await service.from("supplier_bank_accounts").update({ change_acknowledged_at: new Date().toISOString(), change_acknowledged_by: ADMIN }).eq("id", fresh.id);
    await recheckSupplierInvoices(service, TENANT, s.id, "test-ack");
    await runCheck(service, id, TENANT, checkDeps());
    expect(await bankResult(id)).toMatchObject({ result: "pass", status: "ready" });
  });

  it("the change warning stops after 7 days even without an acknowledgement", async () => {
    const s = await supplier("Elm Office Supplies Ltd");
    await sync(s.contact, ACC_A, new Date("2026-11-20T09:00:00Z"));
    await sync(s.contact, ACC_B, new Date("2026-11-24T09:00:00Z"));
    expect(await bankResult(await invoice("Elm Office Supplies Ltd", ACC_B, new Date("2026-11-30T12:00:00Z")))).toMatchObject({ result: "warn" });
    expect(await bankResult(await invoice("Elm Office Supplies Ltd", ACC_B, new Date("2026-12-02T12:00:00Z")))).toMatchObject({ result: "pass" });
  });

  it("an admin-verified account is never overwritten by a sync, and ranks above Xero's", async () => {
    const s = await supplier("Fern Catering Ltd");
    await sync(s.contact, ACC_A, new Date("2026-12-01T09:00:00Z"));
    const flagged = await invoice("Fern Catering Ltd", ACC_C);
    // Verify ACC_C as an admin (recorded as verify_bank_details does), and apply it.
    const { data: v } = await service.from("bank_verifications").insert({ tenant_id: TENANT, invoice_id: flagged, supplier_id: s.id, verified_by: ADMIN, method: "phone_known_number", note: "Synthetic test", display: "Sort code 99-10-03, account ending 3333", bank_hash: hashOf(ACC_C), hash_key_version: BANK_HASH_KEY_VERSION }).select("id").single();
    await service.from("invoices").update({ bank_verified_by: ADMIN, status: "needs_review", checked_at: null }).eq("id", flagged);
    await runBankVerify(service, v!.id, TENANT, { keyring });
    const verified = (await accounts(s.id)).find((r) => r.bank_hash === hashOf(ACC_C))!;
    expect(verified).toMatchObject({ status: "verified", verified_by: ADMIN });

    // Xero changes to ACC_B, then to the verified ACC_C itself: the verified row is never touched.
    await sync(s.contact, ACC_B, new Date("2026-12-02T09:00:00Z"));
    await sync(s.contact, ACC_C, new Date("2026-12-02T10:00:00Z"));
    const after = (await accounts(s.id)).find((r) => r.id === verified.id)!;
    expect(after).toEqual(verified);
    // Ranking: the verified account counts; Xero's ACC_B no longer makes anything pass.
    expect(await bankResult(await invoice("Fern Catering Ltd", ACC_C))).toMatchObject({ result: "pass" });
    expect(await bankResult(await invoice("Fern Catering Ltd", ACC_B))).toMatchObject({ result: "fail" });
  });

  it("details Xero holds that Clearpost can't read: no account stored, and the specific warning", async () => {
    const s = await supplier("Gorse Cleaning Ltd");
    await sync(s.contact, "99-10-01 123456789"); // the Demo Company's 9-digit format
    expect(await accounts(s.id)).toEqual([]);
    expect((await service.from("suppliers").select("xero_bank_unreadable").eq("id", s.id).single()).data).toEqual({ xero_bank_unreadable: true });
    const r = await bankResult(await invoice("Gorse Cleaning Ltd", ACC_A));
    expect(r).toMatchObject({ result: "warn", label: "Xero bank details unreadable" });
    expect(r.reason).toMatch(/^Xero holds bank details that Clearpost can't read/);

    // Later readable: audited as a change, stored, and the marker cleared.
    await sync(s.contact, ACC_A, new Date("2026-12-03T09:00:00Z"));
    expect((await service.from("suppliers").select("xero_bank_unreadable").eq("id", s.id).single()).data).toEqual({ xero_bank_unreadable: false });
    expect((await events("xero.bank_details_changed")).find((d) => d.supplier_id === s.id)).toMatchObject({ change: "changed" });
  });

  it("no details in Xero keeps today's behaviour; a field missing from Xero's response counts as no details", async () => {
    const s = await supplier("Hazel Stationery Ltd");
    await sync(s.contact, "");
    expect(await accounts(s.id)).toEqual([]);
    expect(await bankResult(await invoice("Hazel Stationery Ltd", ACC_A))).toMatchObject({ result: "warn", label: "New bank details" });

    // Missing (as Xero sends a contact whose details were never set): baselined as no details, so details
    // added later are a change, with the warning.
    const t = await supplier("Ivy Signs Ltd");
    expect((await sync(t.contact, undefined, new Date("2026-12-01T09:00:00Z"))).changed).toBe(0);
    expect((await service.from("suppliers").select("xero_bank_seen_at").eq("id", t.id).single()).data!.xero_bank_seen_at).not.toBeNull();
    await sync(t.contact, ACC_A, new Date("2026-12-02T09:00:00Z"));
    expect((await events("xero.bank_details_changed")).find((d) => d.supplier_id === t.id)).toMatchObject({ change: "added" });
    expect(await bankResult(await invoice("Ivy Signs Ltd", ACC_A))).toMatchObject({ result: "warn", label: "Bank details changed in Xero" });
  });

  it("details removed in Xero: the Xero account no longer counts, and the removal is audited", async () => {
    const s = await supplier("Juniper Freight Ltd");
    await sync(s.contact, ACC_A, new Date("2026-12-01T09:00:00Z"));
    await sync(s.contact, "", new Date("2026-12-02T09:00:00Z"));
    expect((await accounts(s.id)).every((r) => r.status === "superseded")).toBe(true);
    expect((await events("xero.bank_details_changed")).find((d) => d.supplier_id === s.id)).toMatchObject({ change: "removed", display: null });
    expect(await bankResult(await invoice("Juniper Freight Ltd", ACC_A))).toMatchObject({ result: "warn", label: "New bank details" });
  });
});

describe("keeping earlier accounts and re-checking other invoices", () => {
  async function verifyOn(invoiceId: string, supplierId: string, text: string, keep: boolean) {
    const n = normaliseBank(uk(text))!;
    const { data: v } = await service.from("bank_verifications").insert({ tenant_id: TENANT, invoice_id: invoiceId, supplier_id: supplierId, verified_by: ADMIN, method: "phone_known_number", note: "Synthetic test", display: n.display, bank_hash: hashOf(text), hash_key_version: BANK_HASH_KEY_VERSION, keep_existing: keep }).select("id").single();
    await service.from("invoices").update({ bank_verified_by: ADMIN, status: "needs_review", checked_at: null }).eq("id", invoiceId);
    await runBankVerify(service, v!.id, TENANT, { keyring });
    return v!.id;
  }

  it("after a verification, the supplier's other open invoices with those details are checked again and pass", async () => {
    const s = await supplier("Kestrel Hire Ltd");
    await sync(s.contact, ACC_A);
    const first = await invoice("Kestrel Hire Ltd", ACC_B);
    const second = await invoice("Kestrel Hire Ltd", ACC_B);
    expect(await bankResult(second)).toMatchObject({ result: "fail" });

    const vid = await verifyOn(first, s.id, ACC_B, false);
    const { data: jobs } = await service.from("jobs").select("payload").eq("tenant_id", TENANT).eq("idempotency_key", `supplier.bank_recheck:verification:${vid}`);
    expect(jobs).toEqual([{ payload: { supplierId: s.id, cause: `verification:${vid}`, excludeInvoiceId: first } }]);

    expect(await recheckSupplierInvoices(service, TENANT, s.id, `verification:${vid}`, first)).toBe(1);
    await runCheck(service, second, TENANT, checkDeps());
    expect(await bankResult(second)).toMatchObject({ result: "pass" });
    // The earlier (Xero) account was superseded: the supplier changed bank.
    expect((await accounts(s.id)).find((r) => r.bank_hash === hashOf(ACC_A))!.status).toBe("superseded");
  });

  it("'the supplier still uses the earlier account too' keeps it on file", async () => {
    const s = await supplier("Larch Joinery Ltd");
    await sync(s.contact, ""); // nothing from Xero
    const a = await invoice("Larch Joinery Ltd", ACC_A);
    await verifyOn(a, s.id, ACC_A, false);
    const b = await invoice("Larch Joinery Ltd", ACC_B);
    expect(await bankResult(b)).toMatchObject({ result: "fail" });
    await verifyOn(b, s.id, ACC_B, true);
    const rows = await accounts(s.id);
    expect(rows.filter((r) => r.status === "verified").map((r) => r.bank_hash).sort()).toEqual([hashOf(ACC_A), hashOf(ACC_B)].sort());
    expect(await bankResult(await invoice("Larch Joinery Ltd", ACC_A))).toMatchObject({ result: "pass" });
    expect(await bankResult(await invoice("Larch Joinery Ltd", ACC_B))).toMatchObject({ result: "pass" });
  });

  it("re-checking leaves alone invoices that are approved or whose own verification is pending", async () => {
    const s = await supplier("Maple Print Ltd");
    await sync(s.contact, ACC_A);
    const approved = await invoice("Maple Print Ltd", ACC_A);
    await service.from("invoices").update({ status: "approved", approved_at: new Date().toISOString() }).eq("id", approved);
    const pending = await invoice("Maple Print Ltd", ACC_B);
    await service.from("bank_verifications").insert({ tenant_id: TENANT, invoice_id: pending, supplier_id: s.id, verified_by: ADMIN, method: "other", note: "Synthetic", display: "x", bank_hash: hashOf(ACC_B), hash_key_version: BANK_HASH_KEY_VERSION });
    expect(await recheckSupplierInvoices(service, TENANT, s.id, "test-skip")).toBe(0);
    expect((await service.from("invoices").select("status").eq("id", approved).single()).data).toEqual({ status: "approved" });
  });
});
