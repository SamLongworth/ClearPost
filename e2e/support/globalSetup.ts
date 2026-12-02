// Before the end-to-end run (local stack only):
//  - write this run's synthetic invoice and its fixture entry;
//  - clear the test users' authenticators, so enrolment starts fresh (a key is only known to the run that
//    enrolled it);
//  - create one ready, checked invoice with a linked supplier in the test tenant, for the approval test;
//  - create an invoice whose posting failed in each seed tenant, for the posting panel (admin and viewer);
//  - create a flagged invoice whose bank details differ, for bank verification (admin);
//  - create an invoice matching bank details that changed in Xero, for "Acknowledge" (admin).
import { randomInt, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { OUT, localSupabase, writeE2eInvoice } from "./env";

export const E2E_ADMIN = "admin@other-co.example.test";
const E2E_USERS = [E2E_ADMIN, "viewer@hartley-webb.example.test"];
const OTHER_CO = "00000000-0000-4000-8000-000000000002";
const HARTLEY_WEBB = "00000000-0000-4000-8000-000000000001";
export const FAILED_XERO_MESSAGE = "Account code '7400' has been archived, or deleted.";
const FAILED_REASON = "The nominal code 7400 is archived in Xero. Restore the account in Xero and retry, or send the invoice back to review, correct it there and approve it again with another code.";

/** An approved invoice whose posting failed, as the posting job leaves it (synthetic, never sent anywhere). */
async function failedInvoice(service: SupabaseClient, tenantId: string, supplierName: string): Promise<{ id: string; number: string }> {
  const id = randomUUID();
  const number = `E2E-F-${randomInt(100000, 999999)}`;
  const now = new Date().toISOString();
  const { error } = await service.from("invoices").insert({
    id,
    tenant_id: tenantId,
    source: "upload",
    status: "failed",
    supplier_name_raw: supplierName,
    invoice_number: number,
    invoice_date: now.slice(0, 10),
    currency: "GBP",
    net: 50,
    vat: 10,
    gross: 60,
    nominal_suggested: "7400",
    checks: { results: [], label: "5 of 5 passed" },
    checked_at: now,
    approved_at: now,
    post_requested_at: now,
    error: FAILED_REASON,
  });
  if (error) throw new Error("Could not create the failed test invoice.");
  const { error: pErr } = await service.from("xero_postings").insert({ invoice_id: id, tenant_id: tenantId, state: "failed", failure_code: "account_archived", failure_reason: FAILED_REASON, xero_message: FAILED_XERO_MESSAGE });
  if (pErr) throw new Error("Could not create the failed test posting.");
  return { id, number };
}

export default async function globalSetup() {
  const inv = await writeE2eInvoice();
  // Authenticator keys from an earlier run are useless once the factors are cleared below.
  for (const e of readdirSync(OUT)) if (e.startsWith("mfa-")) rmSync(join(OUT, e));
  const { url, serviceKey } = localSupabase();
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: users, error } = await service.auth.admin.listUsers({ perPage: 200 });
  if (error) throw new Error("Could not list local users.");
  for (const email of E2E_USERS) {
    const user = users.users.find((u) => u.email === email);
    if (!user) throw new Error(`Seed user ${email} is missing: run supabase db reset.`);
    const { data: factors } = await service.auth.admin.mfa.listFactors({ userId: user.id });
    for (const f of factors?.factors ?? []) await service.auth.admin.mfa.deleteFactor({ userId: user.id, id: f.id });
  }

  // A supplier linked to a (pretend) Xero contact, and a ready invoice from it that nobody in the test uploaded.
  const { data: supplier, error: supErr } = await service
    .from("suppliers")
    .upsert({ tenant_id: OTHER_CO, xero_contact_id: "e2e-approval-supplier", name: "Larkfield Test Services Ltd", is_supplier: true }, { onConflict: "tenant_id,xero_contact_id" })
    .select("id")
    .single();
  if (supErr || !supplier) throw new Error("Could not create the test supplier.");
  const readyId = randomUUID();
  const readyNumber = `E2E-R-${randomInt(100000, 999999)}`;
  const net = randomInt(1000, 99999) / 100;
  const { error: invErr } = await service.from("invoices").insert({
    id: readyId,
    tenant_id: OTHER_CO,
    source: "upload",
    status: "ready",
    supplier_id: supplier.id,
    supplier_name_raw: "Larkfield Test Services Ltd",
    invoice_number: readyNumber,
    invoice_date: new Date().toISOString().slice(0, 10),
    currency: "GBP",
    net,
    vat: Math.round(net * 20) / 100,
    gross: Math.round(net * 120) / 100,
    nominal_suggested: "7400",
    checks: { results: [], label: "5 of 5 passed" },
    checked_at: new Date().toISOString(),
  });
  if (invErr) throw new Error("Could not create the ready test invoice.");

  const failedAdmin = await failedInvoice(service, OTHER_CO, "Larkfield Test Services Ltd");
  const failedViewer = await failedInvoice(service, HARTLEY_WEBB, "Larkfield Test Services Ltd");

  // Flagged: bank details differ. The ciphertext is a placeholder (this setup never holds the encryption keys),
  // so applying the verification later fails safely; the test covers recording it.
  const bankId = randomUUID();
  const now = new Date().toISOString();
  const { error: bankInvErr } = await service.from("invoices").insert({
    id: bankId,
    tenant_id: OTHER_CO,
    source: "upload",
    status: "flagged",
    supplier_id: supplier.id,
    supplier_name_raw: "Larkfield Test Services Ltd",
    invoice_number: `E2E-B-${randomInt(100000, 999999)}`,
    invoice_date: now.slice(0, 10),
    currency: "GBP",
    net: 80,
    vat: 16,
    gross: 96,
    nominal_suggested: "7400",
    checks: { results: [{ check: "bank", result: "fail", label: "Bank details differ", reason: "The bank details differ from the account on file for this supplier." }], label: "Bank details differ" },
    checked_at: now,
    error: "The bank details differ from the account on file for this supplier.",
  });
  if (bankInvErr) throw new Error("Could not create the bank test invoice.");
  const { error: bankErr } = await service.from("invoice_bank_details").insert({ invoice_id: bankId, tenant_id: OTHER_CO, bank_encrypted: "e2e-placeholder", key_version: 1, bank_hash: `e2e-${bankId}`, hash_key_version: 1, display: "Sort code 99-01-23, account ending 5678" });
  if (bankErr) throw new Error("Could not create the bank test details.");

  // Needs review: the bank details match details that changed in Xero yesterday (synthetic), for "Acknowledge".
  const { data: rowan, error: rowanErr } = await service
    .from("suppliers")
    .upsert({ tenant_id: OTHER_CO, xero_contact_id: "e2e-xero-change-supplier", name: "Rowan Test Supplies Ltd", is_supplier: true }, { onConflict: "tenant_id,xero_contact_id" })
    .select("id")
    .single();
  if (rowanErr || !rowan) throw new Error("Could not create the Xero-change test supplier.");
  const changeId = randomUUID();
  const changeReason = "These bank details match the supplier's record in Xero, but they changed there on 2026-12-01. Confirm the change with the supplier, using a number you already hold, before paying.";
  const { error: changeErr } = await service.from("invoices").insert({
    id: changeId,
    tenant_id: OTHER_CO,
    source: "upload",
    status: "needs_review",
    supplier_id: rowan.id,
    supplier_name_raw: "Rowan Test Supplies Ltd",
    invoice_number: `E2E-X-${randomInt(100000, 999999)}`,
    invoice_date: now.slice(0, 10),
    currency: "GBP",
    net: 40,
    vat: 8,
    gross: 48,
    nominal_suggested: "7400",
    checks: { results: [{ check: "bank", result: "warn", label: "Bank details changed in Xero", reason: changeReason }], label: "Bank details changed in Xero" },
    checked_at: now,
    error: changeReason,
  });
  if (changeErr) throw new Error("Could not create the Xero-change test invoice.");
  const changeHash = `e2e-change-${changeId}`;
  const { error: cbErr } = await service.from("invoice_bank_details").insert({ invoice_id: changeId, tenant_id: OTHER_CO, bank_encrypted: "e2e-placeholder", key_version: 1, bank_hash: changeHash, hash_key_version: 1, display: "Sort code 99-04-05, account ending 4321" });
  const { error: caErr } = await service.from("supplier_bank_accounts").insert({ tenant_id: OTHER_CO, supplier_id: rowan.id, bank_encrypted: "e2e-placeholder", key_version: 1, bank_hash: changeHash, hash_key_version: 1, display: "Sort code 99-04-05, account ending 4321", source: "xero", status: "unverified", xero_changed_at: new Date(Date.now() - 86_400_000).toISOString() });
  if (cbErr || caErr) throw new Error("Could not create the Xero-change test bank details.");

  // Department approval portal: two ready Other Co invoices with a stored document and lines (one to approve,
  // one whose request is cancelled), and a Hartley & Webb invoice already sent to the seeded budget holder,
  // which the budget holder invited in this run must never be able to see.
  const pdf = readFileSync(inv.pdfPath);
  async function portalInvoice(tenantId: string, supplierId: string | null, supplierName: string, n: string, net: number): Promise<string> {
    const id = randomUUID();
    const path = `${tenantId}/${id}`;
    const up = await service.storage.from("invoices").upload(path, pdf, { contentType: "application/pdf", upsert: true });
    if (up.error) throw new Error("Could not store the portal test document.");
    const { error: e1 } = await service.from("invoices").insert({
      id, tenant_id: tenantId, source: "upload", status: "ready", supplier_id: supplierId, supplier_name_raw: supplierName,
      invoice_number: n, invoice_date: now.slice(0, 10), due_date: now.slice(0, 10), currency: "GBP",
      net, vat: Math.round(net * 20) / 100, gross: Math.round(net * 120) / 100, nominal_suggested: "7400", file_path: path,
      checks: { results: [{ check: "duplicate", result: "pass", label: "No duplicate", reason: "x" }, { check: "bank", result: "fail", label: "Bank details differ", reason: "The bank details differ from the account on file" }], label: "Bank details differ" },
      checked_at: now,
    });
    if (e1) throw new Error("Could not create the portal test invoice.");
    const { error: e2 } = await service.from("invoice_lines").insert([
      { tenant_id: tenantId, invoice_id: id, line_no: 1, description: "Event stand hire", quantity: 1, unit_amount: net - 20, net: net - 20, vat: Math.round((net - 20) * 20) / 100, vat_rate: 20 },
      { tenant_id: tenantId, invoice_id: id, line_no: 2, description: "Delivery", quantity: 2, unit_amount: 10, net: 20, vat: 4, vat_rate: 20 },
    ]);
    if (e2) throw new Error("Could not create the portal test lines.");
    return id;
  }
  const portalNumber1 = `E2E-P1-${randomInt(100000, 999999)}`;
  const portalNumber2 = `E2E-P2-${randomInt(100000, 999999)}`;
  const portalId1 = await portalInvoice(OTHER_CO, supplier.id, "Larkfield Test Services Ltd", portalNumber1, 1250);
  const portalId2 = await portalInvoice(OTHER_CO, supplier.id, "Larkfield Test Services Ltd", portalNumber2, 310);
  // Stage 4 journey: send, rename, decide (d1); a budget holder recorded as uploader (d2); removal (d3).
  const deptNumbers = [1, 2, 3].map((i) => `E2E-D${i}-${randomInt(100000, 999999)}`);
  const deptIds = [] as string[];
  for (const [i, n] of deptNumbers.entries()) deptIds.push(await portalInvoice(OTHER_CO, supplier.id, "Larkfield Test Services Ltd", n, 410 + i * 37));
  const hiddenNumber = `E2E-HIDDEN-${randomInt(100000, 999999)}`;
  const hiddenId = await portalInvoice(HARTLEY_WEBB, null, "Hidden Supplier Ltd", hiddenNumber, 999);
  const { data: hiddenReq, error: hrErr } = await service
    .from("approval_requests")
    .insert({ tenant_id: HARTLEY_WEBB, invoice_id: hiddenId, requested_by: "00000000-0000-4000-8000-0000000000a1", assignee: "00000000-0000-4000-8000-0000000000c1", department_id: "00000000-0000-4000-8000-0000000000d1" })
    .select("id")
    .single();
  if (hrErr || !hiddenReq) throw new Error("Could not create the other budget holder's request (is the seed budget holder there? run supabase db reset).");

  writeFileSync(join(OUT, "run.json"), JSON.stringify({ ...inv, readyId, readyNumber, failedAdminId: failedAdmin.id, failedViewerId: failedViewer.id, bankId, changeId,
    portalId1, portalNumber1, portalId2, portalNumber2, hiddenId, hiddenNumber, hiddenRequestId: hiddenReq.id, deptIds, deptNumbers }));
}
