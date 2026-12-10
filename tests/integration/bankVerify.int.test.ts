/*
  Integration test: applying a bank verification (the invoice.bank_verify job) and the checks that follow,
  against the LOCAL database, with real encryption under a test key. The verification itself is recorded the
  way verify_bank_details() records it (that function is covered by database test 160).
*/
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { createFixtureCodingProvider } from "@/lib/ai/coding";
import { RunSpendGuard } from "@/lib/ai/spend";
import { BANK_HASH_KEY_VERSION } from "@/lib/crypto/bank";
import { open, parseKeyring, seal, SecretBoxError } from "@/lib/crypto/secretBox";
import { failBankVerification, invoiceBankAad, runBankVerify, supplierBankAad } from "@/modules/ap/pipeline/bankVerify";
import { runCheck } from "@/modules/ap/pipeline/check";
import type { CheckJobDeps } from "@/modules/ap/pipeline/check";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const SUPPLIER = randomUUID();
const OLD_ACCOUNT = "hash-old-account";
const keyring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
const wrongKeyring = parseKeyring(`1:${randomBytes(32).toString("base64")}`);
const DETAILS = JSON.stringify({ sort_code: "99-01-23", account_number: "12345678", iban: null }); // synthetic
let ADMIN: string;
let seq = 0;

function checkDeps(): CheckJobDeps {
  return { codingProvider: createFixtureCodingProvider(() => null), guardFor: () => new RunSpendGuard(1), usdGbpRate: 0.8, now: () => new Date("2026-12-02T12:00:00Z") };
}

/** An extracted invoice from the supplier with its bank details sealed as extraction stores them, then checked. */
async function checkedInvoice(bankHash: string): Promise<string> {
  const id = randomUUID();
  const net = 200 + ++seq * 11;
  const { error } = await service.from("invoices").insert({
    id, tenant_id: TENANT, source: "upload", status: "needs_review", doc_type: "invoice",
    supplier_name_raw: "Brightwell Packaging Ltd", invoice_number: `BV-${seq}-${id.slice(0, 6)}`, invoice_date: "2026-11-20", currency: "GBP",
    net, vat: net * 0.2, gross: net * 1.2, file_sha256: id.replace(/-/g, "").padEnd(64, "0"),
    extraction: { doc_type: "invoice", bank_printed: true, meta: { final_problems: [] } },
  });
  expect(error).toBeNull();
  expect((await service.from("invoice_lines").insert({ tenant_id: TENANT, invoice_id: id, line_no: 1, description: "Corrugated boxes", net, vat_rate: 20, vat: net * 0.2 })).error).toBeNull();
  const sealed = seal(DETAILS, invoiceBankAad(TENANT, id), keyring);
  expect((await service.from("invoice_bank_details").insert({ invoice_id: id, tenant_id: TENANT, bank_encrypted: sealed.ciphertext, key_version: sealed.keyVersion, bank_hash: bankHash, hash_key_version: BANK_HASH_KEY_VERSION, display: "Sort code 99-01-23, account ending 5678" })).error).toBeNull();
  await runCheck(service, id, TENANT, checkDeps());
  return id;
}

/** What verify_bank_details() does in the database, done here as the server. */
async function recordVerification(invoiceId: string, bankHash: string): Promise<string> {
  const { data, error } = await service
    .from("bank_verifications")
    .insert({ tenant_id: TENANT, invoice_id: invoiceId, supplier_id: SUPPLIER, verified_by: ADMIN, method: "phone_known_number", note: "Called the number on our contract", display: "Sort code 99-01-23, account ending 5678", bank_hash: bankHash, hash_key_version: BANK_HASH_KEY_VERSION })
    .select("id")
    .single();
  expect(error).toBeNull();
  await service.from("invoices").update({ bank_verified_by: ADMIN, status: "needs_review", checked_at: null, error: "Bank details verified by an admin. The checks are running again." }).eq("id", invoiceId);
  return data!.id;
}

async function state(invoiceId: string, verificationId: string) {
  const [{ data: inv }, { data: v }, { data: accounts }, { data: events }, { data: jobs }] = await Promise.all([
    service.from("invoices").select("status, checks, checked_at, bank_verified_by").eq("id", invoiceId).single(),
    service.from("bank_verifications").select("state, supplier_bank_account_id, applied_at").eq("id", verificationId).single(),
    service.from("supplier_bank_accounts").select("id, bank_hash, bank_encrypted, key_version, status, source, verified_by, verified_note, first_invoice_id").eq("supplier_id", SUPPLIER),
    service.from("invoice_events").select("event_type, detail").eq("invoice_id", invoiceId).order("id"),
    service.from("jobs").select("type, idempotency_key").eq("tenant_id", TENANT).eq("payload->>invoiceId", invoiceId),
  ]);
  const bank = (inv!.checks?.results ?? []).find((r: { check: string }) => r.check === "bank");
  return { inv: inv!, bank, v: v!, accounts: accounts ?? [], events: (events ?? []) as { event_type: string; detail: Record<string, unknown> }[], jobs: jobs ?? [] };
}

beforeAll(async () => {
  const { data: user, error: userErr } = await service.auth.admin.createUser({ email: `bank-admin-${TENANT.slice(0, 8)}@example.test`, email_confirm: true });
  expect(userErr).toBeNull();
  ADMIN = user.user!.id;
  expect((await service.from("tenants").insert({ id: TENANT, name: "Bank Verify Test Ltd", slug: `int-bank-${TENANT.slice(0, 8)}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  expect((await service.from("memberships").insert({ user_id: ADMIN, tenant_id: TENANT, role: "admin" })).error).toBeNull();
  expect((await service.from("suppliers").insert({ id: SUPPLIER, tenant_id: TENANT, xero_contact_id: `x-${SUPPLIER}`, name: "Brightwell Packaging Ltd", is_supplier: true, default_tax_type: "INPUT2" })).error).toBeNull();
  expect((await service.from("nominal_accounts").insert({ tenant_id: TENANT, xero_account_id: `a-5010-${TENANT}`, code: "5010", name: "Packaging", class: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" })).error).toBeNull();
  expect((await service.from("tax_rates").insert({ tenant_id: TENANT, tax_type: "INPUT2", name: "20% (VAT on Expenses)", effective_rate: 20, status: "ACTIVE", can_apply_to_expenses: true })).error).toBeNull();
  expect((await service.from("supplier_coding_history").insert({ tenant_id: TENANT, supplier_id: SUPPLIER, nominal: "5010", tax_type: "INPUT2", uses: 12 })).error).toBeNull();
  // The account on file before the supplier changed bank.
  expect((await service.from("supplier_bank_accounts").insert({ tenant_id: TENANT, supplier_id: SUPPLIER, bank_encrypted: "old-ciphertext", key_version: 1, bank_hash: OLD_ACCOUNT, hash_key_version: BANK_HASH_KEY_VERSION, display: "Sort code 99-01-01, account ending 0001", source: "xero" })).error).toBeNull();
}, 60_000);

describe("applying a bank verification", () => {
  it("re-seals the details under the supplier, supersedes the old account, and the checks then pass", async () => {
    const id = await checkedInvoice("hash-new-account");
    expect((await state(id, id)).inv.status).toBe("flagged"); // bank details differ from the account on file
    const vid = await recordVerification(id, "hash-new-account");

    await runBankVerify(service, vid, TENANT, { keyring });
    let s = await state(id, vid);
    expect(s.v.state).toBe("applied");
    const verified = s.accounts.find((a) => a.bank_hash === "hash-new-account")!;
    expect(verified).toMatchObject({ status: "verified", source: "invoice", verified_by: ADMIN, verified_note: "Called the number on our contract", first_invoice_id: id });
    expect(s.v.supplier_bank_account_id).toBe(verified.id);
    // Sealed for the supplier's record: opens there, and only there.
    expect(open({ ciphertext: verified.bank_encrypted, keyVersion: verified.key_version }, supplierBankAad(TENANT, SUPPLIER), keyring)).toBe(DETAILS);
    expect(() => open({ ciphertext: verified.bank_encrypted, keyVersion: verified.key_version }, invoiceBankAad(TENANT, id), keyring)).toThrow(SecretBoxError);
    expect(verified.bank_encrypted).not.toContain("12345678");
    expect(s.accounts.find((a) => a.bank_hash === OLD_ACCOUNT)!.status).toBe("superseded");
    const ev = s.events.find((e) => e.event_type === "invoice.bank_account_verified")!;
    expect(ev.detail).toMatchObject({ display: "Sort code 99-01-23, account ending 5678", superseded: 1 });
    expect(JSON.stringify(s.events)).not.toMatch(/12345678|99-01-23-?12/);
    expect(s.jobs.map((j) => j.idempotency_key)).toContain(`invoice.check:${id}:bank:${vid}`);

    // The checks run again (the queued job): the bank check passes against the verified account.
    await runCheck(service, id, TENANT, checkDeps());
    s = await state(id, vid);
    expect(s.bank).toMatchObject({ result: "pass" });
    expect(s.inv.status).toBe("ready");
    expect(s.inv.bank_verified_by).toBe(ADMIN); // still recorded, so this admin cannot approve it

    // Repeating the job changes nothing.
    await runBankVerify(service, vid, TENANT, { keyring });
    const again = await state(id, vid);
    expect(again.accounts.filter((a) => a.bank_hash === "hash-new-account")).toHaveLength(1);
    expect(again.events.filter((e) => e.event_type === "invoice.bank_account_verified")).toHaveLength(1);
  });

  it("after the change, an invoice with the old (superseded) details is flagged", async () => {
    const id = await checkedInvoice(OLD_ACCOUNT);
    const s = await state(id, id);
    expect(s.inv.status).toBe("flagged");
    expect(s.bank).toMatchObject({ result: "fail" });
  });

  it("an invoice with the newly verified details passes the bank check straight away", async () => {
    const id = await checkedInvoice("hash-new-account");
    expect((await state(id, id)).bank).toMatchObject({ result: "pass" });
  });

  it("cannot decrypt (wrong keys): the job fails; once it is given up, the verification is failed and the checks run again", async () => {
    const id = await checkedInvoice("hash-third-account");
    const vid = await recordVerification(id, "hash-third-account");
    await expect(runBankVerify(service, vid, TENANT, { keyring: wrongKeyring })).rejects.toBeInstanceOf(SecretBoxError);
    expect((await state(id, vid)).v.state).toBe("pending");

    await failBankVerification(service, vid, TENANT); // what the worker does when the job is dead
    await runCheck(service, id, TENANT, checkDeps());
    const s = await state(id, vid);
    expect(s.v.state).toBe("failed");
    expect(s.accounts.some((a) => a.bank_hash === "hash-third-account")).toBe(false);
    expect(s.events.map((e) => e.event_type)).toContain("invoice.bank_verification_failed");
    expect(s.inv.status).toBe("flagged"); // not left waiting, and not passed
  });

  it("bank details changed after they were verified: not applied", async () => {
    const id = await checkedInvoice("hash-fourth-account");
    const vid = await recordVerification(id, "hash-fourth-account");
    await service.from("invoice_bank_details").update({ bank_hash: "hash-something-else" }).eq("invoice_id", id);
    await runBankVerify(service, vid, TENANT, { keyring });
    const s = await state(id, vid);
    expect(s.v.state).toBe("failed");
    expect(s.accounts.some((a) => a.bank_hash === "hash-fourth-account" || a.bank_hash === "hash-something-else")).toBe(false);
    expect(s.events.find((e) => e.event_type === "invoice.bank_verification_failed")!.detail.summary).toMatch(/changed after they were verified/);
  });
});
