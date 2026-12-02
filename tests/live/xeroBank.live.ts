/*
  LIVE check of suppliers' bank details from Xero (stage 3b), against the Demo Company connected to the seed
  tenant Hartley & Webb in the LOCAL database. Run with `npm run xero:live:bank`; repeat after each step of the
  live check in docs/week3-plan.md.

  Each run: (1) runs the real Xero sync (GET requests only; nothing is written to Xero); (2) reports what is
  stored for Brightwell Packaging Ltd. (masked display, source, status, change date, acknowledged or not) and
  its recent change events; (3) runs the bank check on two synthetic Brightwell invoices, created on the first
  run and checked again on later runs: A prints 99-01-23 12345678, B prints 99-01-23 87654321.
  Prints masked values only. No model is called.
*/
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { createFixtureCodingProvider } from "@/lib/ai/coding";
import { NoSpendGuard } from "@/lib/ai/spend";
import { BANK_HASH_KEY_VERSION, bankHashKeyFromEnv, hashBank, normaliseBank, type BankInput } from "@/lib/crypto/bank";
import { keyringFromEnv, seal } from "@/lib/crypto/secretBox";
import { runXeroSync } from "@/lib/xero/connection";
import { invoiceBankAad } from "@/modules/ap/pipeline/bankVerify";
import { runCheck } from "@/modules/ap/pipeline/check";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";

if (process.env.CLEARPOST_XERO_LIVE_RUN !== "demo-company-only") throw new Error("Run the live check with npm run xero:live:bank.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("The live check uses the local database only.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = "00000000-0000-4000-8000-000000000001";
// Each has its own total, unlike any other test invoice, so the duplicate check stays out of the way.
const INVOICES: { suffix: string; bank: BankInput; net: number }[] = [
  { suffix: "A", bank: { sort_code: "99-01-23", account_number: "12345678", iban: null }, net: 101.17 },
  { suffix: "B", bank: { sort_code: "99-01-23", account_number: "87654321", iban: null }, net: 102.23 },
];
const money = (net: number) => ({ net, vat: Math.round(net * 20) / 100, gross: Math.round(net * 120) / 100 });

it("live bank details check", async () => {
  const { data: conn } = await service.from("connections").select("id, status, external_org_name").eq("tenant_id", TENANT).eq("provider", "xero").single();
  if (!conn || conn.status !== "connected") throw new Error("Hartley & Webb is not connected to Xero.");
  if (!/demo company/i.test(conn.external_org_name ?? "")) throw new Error("STOP: not connected to the Demo Company.");
  await runXeroSync(service, conn.id);

  const { data: sup } = await service.from("suppliers").select("id, name, xero_bank_seen_at, xero_bank_unreadable").eq("tenant_id", TENANT).ilike("name", "Brightwell%").single();
  if (!sup) throw new Error("Brightwell Packaging Ltd. has not been synced.");
  const [{ data: accounts }, { data: changes }] = await Promise.all([
    service.from("supplier_bank_accounts").select("display, source, status, xero_changed_at, change_acknowledged_at, created_at").eq("supplier_id", sup.id).order("created_at"),
    service.from("invoice_events").select("created_at, detail").eq("tenant_id", TENANT).eq("event_type", "xero.bank_details_changed").eq("detail->>supplier_id", sup.id).order("id", { ascending: false }).limit(3),
  ]);

  const keyring = keyringFromEnv();
  const hashKey = bankHashKeyFromEnv();
  const checked: Record<string, unknown>[] = [];
  for (const spec of INVOICES) {
    const number = `CP-BANKCHECK-${spec.suffix}`;
    const { data: existing } = await service.from("invoices").select("id, status").eq("tenant_id", TENANT).eq("invoice_number", number).maybeSingle();
    let id = existing?.id as string | undefined;
    if (!id) {
      id = crypto.randomUUID();
      const path = invoicePath(TENANT, id);
      await service.storage.from(INVOICE_BUCKET).upload(path, new TextEncoder().encode("%PDF-1.7\n% synthetic live bank check, not a real invoice\n"), { contentType: "application/pdf" });
      const { error } = await service.from("invoices").insert({
        id, tenant_id: TENANT, source: "upload", status: "needs_review", doc_type: "invoice", file_path: path,
        supplier_name_raw: sup.name, invoice_number: number, invoice_date: new Date().toISOString().slice(0, 10), currency: "GBP",
        ...money(spec.net), file_sha256: id.replace(/-/g, "").padEnd(64, "0"),
        extraction: { doc_type: "invoice", bank_printed: true, meta: { final_problems: [] } },
      });
      if (error) throw new Error(`Could not create ${number}.`);
      await service.from("invoice_lines").insert({ tenant_id: TENANT, invoice_id: id, line_no: 1, description: "Synthetic live bank check", net: spec.net, vat_rate: 20, vat: money(spec.net).vat });
      const n = normaliseBank(spec.bank)!;
      const sealed = seal(JSON.stringify(spec.bank), invoiceBankAad(TENANT, id), keyring);
      await service.from("invoice_bank_details").insert({ invoice_id: id, tenant_id: TENANT, bank_encrypted: sealed.ciphertext, key_version: sealed.keyVersion, bank_hash: hashBank(n.key, hashKey), hash_key_version: BANK_HASH_KEY_VERSION, display: n.display });
    } else if (["needs_review", "ready", "flagged"].includes(existing!.status)) {
      // Checked again, with this script's current amounts (earlier versions used a total that clashed).
      await service.from("invoices").update({ status: "needs_review", checked_at: null, ...money(spec.net) }).eq("id", id);
      await service.from("invoice_lines").update({ net: spec.net, vat: money(spec.net).vat }).eq("invoice_id", id).eq("line_no", 1);
    }
    await runCheck(service, id, TENANT, { codingProvider: createFixtureCodingProvider(() => null), guardFor: () => new NoSpendGuard(), usdGbpRate: 0.8 });
    const { data: inv } = await service.from("invoices").select("status, checks").eq("id", id).single();
    const bank = (inv!.checks?.results ?? []).find((r: { check: string }) => r.check === "bank");
    checked.push({ invoice: number, prints: normaliseBank(spec.bank)!.display, status: inv!.status, bankCheck: bank?.result, label: bank?.label, reason: bank?.reason, open: `http://localhost:3000/review-queue/${id}` });
  }

  const report = {
    supplier: sup.name,
    baselined: sup.xero_bank_seen_at !== null,
    xeroDetailsUnreadable: sup.xero_bank_unreadable,
    storedAccounts: (accounts ?? []).map((a) => ({ display: a.display, source: a.source, status: a.status, changedInXero: a.xero_changed_at?.slice(0, 10) ?? null, acknowledged: a.change_acknowledged_at !== null })),
    recentChangeEvents: (changes ?? []).map((c) => `${c.created_at.slice(0, 16)} ${(c.detail as { summary: string }).summary}`),
    invoices: checked,
  };
  mkdirSync("evals/reports", { recursive: true });
  writeFileSync(`evals/reports/xero-bank-live-${Date.now()}.json`, JSON.stringify(report, null, 2));
  console.log(`\n===== LIVE XERO BANK DETAILS CHECK =====\n${JSON.stringify(report, null, 2)}`);
  expect(checked).toHaveLength(2);
});
