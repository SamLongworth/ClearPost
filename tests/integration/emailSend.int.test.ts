/*
  Integration test: the email.send job against the LOCAL database. Requests are created as the database's
  department-approval functions leave them (those functions, and the jobs they queue, are covered by database
  test 180). Checks who gets each email, that it holds exactly the invoice number, supplier name and an
  open-only link (never the amount or bank details), and that each is recorded once. Synthetic values only.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { runEmailSend, type EmailJobDeps } from "@/modules/ap/pipeline/emailSend";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const BASE = "http://localhost:3000";
let REQUESTER: string;
let HOLDER: string;
let REQUESTER_EMAIL: string;
let HOLDER_EMAIL: string;
let DEPT: string;
let seq = 0;

const deps = (): EmailJobDeps => ({
  base: BASE,
  addressOf: async (id) => (await service.auth.admin.getUserById(id)).data.user?.email ?? null,
});

async function invoiceWithRequest(state: "pending" | "approved" | "rejected" | "cancelled" = "pending") {
  const invoiceId = randomUUID();
  const n = ++seq;
  expect((await service.from("invoices").insert({
    id: invoiceId, tenant_id: TENANT, source: "upload", status: "ready", checked_at: new Date().toISOString(),
    supplier_name_raw: "Brightwell Packaging Ltd", invoice_number: `BW-77${n}`, invoice_date: "2026-11-20",
    net: 1028.8, vat: 205.76, gross: 1234.56, nominal_suggested: "5010",
  })).error).toBeNull();
  expect((await service.from("invoice_bank_details").insert({ invoice_id: invoiceId, tenant_id: TENANT, bank_encrypted: "synthetic", key_version: 1, bank_hash: `h-${invoiceId}`, hash_key_version: 1, display: "Sort code 99-01-23, account ending 5678" })).error).toBeNull();
  const decided = state === "pending" ? {} : { state, decided_at: new Date().toISOString(), decision_comment: state === "rejected" ? "Not our budget" : null };
  const { data, error } = await service
    .from("approval_requests")
    .insert({ tenant_id: TENANT, invoice_id: invoiceId, requested_by: REQUESTER, assignee: HOLDER, department_id: DEPT, note: "Please check the 1,234.56 total", ...decided })
    .select("id")
    .single();
  expect(error).toBeNull();
  return { invoiceId, requestId: data!.id as string, number: `BW-77${n}` };
}

async function outbox(requestId: string) {
  const { data } = await service.from("email_outbox").select("*").eq("request_id", requestId).order("created_at");
  return data ?? [];
}

beforeAll(async () => {
  const mk = async (label: string) => {
    const email = `${label}-${TENANT.slice(0, 8)}@example.test`;
    const { data } = await service.auth.admin.createUser({ email, email_confirm: true });
    return { id: data.user!.id, email };
  };
  const r = await mk("requester");
  const h = await mk("holder");
  REQUESTER = r.id;
  REQUESTER_EMAIL = r.email;
  HOLDER = h.id;
  HOLDER_EMAIL = h.email;
  expect((await service.from("tenants").insert({ id: TENANT, name: "Email Test Ltd", slug: `int-email-${TENANT.slice(0, 8)}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  expect((await service.from("memberships").insert([{ user_id: REQUESTER, tenant_id: TENANT, role: "approver" }, { user_id: HOLDER, tenant_id: TENANT, role: "budget_holder" }])).error).toBeNull();
  const { data: d } = await service.from("departments").insert({ tenant_id: TENANT, name: "Marketing" }).select("id").single();
  DEPT = d!.id;
  expect((await service.from("department_members").insert({ department_id: DEPT, tenant_id: TENANT, user_id: HOLDER })).error).toBeNull();
}, 60_000);

describe("email.send", () => {
  it("request arrived: to the budget holder, exactly number, supplier and a portal link; recorded once; nothing sent", async () => {
    const { requestId, number } = await invoiceWithRequest();
    expect(await runEmailSend(service, { template: "approval_requested", requestId }, TENANT, deps())).toBe("sent");
    const [row, ...more] = await outbox(requestId);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ template: "approval_requested", to_user_id: HOLDER, to_address: HOLDER_EMAIL, state: "outbox", link: `${BASE}/portal/${requestId}` });
    expect(row.subject).toBe(`Approval requested: invoice ${number} from Brightwell Packaging Ltd`);
    expect(row.body_text).toContain(`Invoice: ${number}\nSupplier: Brightwell Packaging Ltd\n`);
    expect(row.body_text).toContain(`${BASE}/portal/${requestId}\n`);
    // Never the amount (in any form), bank details, the requester's note or the document.
    expect(`${row.subject}\n${row.body_text}`).not.toMatch(/1234|1,234|1028|205\.76|ending 5678|99-01-23|Please check|\.pdf/);
    // Running the job again records nothing more.
    expect(await runEmailSend(service, { template: "approval_requested", requestId }, TENANT, deps())).toBe("skipped");
    expect(await outbox(requestId)).toHaveLength(1);
  });

  it("decision made: to the requester, with a link to the invoice in the AP app", async () => {
    const { invoiceId, requestId, number } = await invoiceWithRequest("rejected");
    expect(await runEmailSend(service, { template: "approval_decided", requestId }, TENANT, deps())).toBe("sent");
    const [row] = await outbox(requestId);
    expect(row).toMatchObject({ template: "approval_decided", to_user_id: REQUESTER, to_address: REQUESTER_EMAIL, link: `${BASE}/review-queue/${invoiceId}` });
    expect(row.subject).toBe(`Invoice ${number} from Brightwell Packaging Ltd was rejected`);
    expect(row.body_text).not.toMatch(/Not our budget|1234|1,234/); // the comment and amount stay in the app
  });

  it("cancellation notice: to the budget holder", async () => {
    const { requestId } = await invoiceWithRequest("cancelled");
    expect(await runEmailSend(service, { template: "approval_cancelled", requestId }, TENANT, deps())).toBe("sent");
    expect((await outbox(requestId))[0]).toMatchObject({ template: "approval_cancelled", to_user_id: HOLDER, link: `${BASE}/portal/${requestId}` });
  });

  it("a request cancelled before its email went out: no 'request arrived' email", async () => {
    const { requestId } = await invoiceWithRequest("cancelled");
    expect(await runEmailSend(service, { template: "approval_requested", requestId }, TENANT, deps())).toBe("skipped");
    expect(await outbox(requestId)).toEqual([]);
  });

  it("a recipient who is no longer a member gets nothing", async () => {
    const { requestId } = await invoiceWithRequest();
    await service.from("memberships").delete().eq("tenant_id", TENANT).eq("user_id", HOLDER);
    try {
      expect(await runEmailSend(service, { template: "approval_requested", requestId }, TENANT, deps())).toBe("skipped");
    } finally {
      await service.from("memberships").insert({ user_id: HOLDER, tenant_id: TENANT, role: "budget_holder" });
    }
    expect(await outbox(requestId)).toEqual([]);
  });

  it("a budget holder who was removed is still told their requests were cancelled", async () => {
    const { requestId } = await invoiceWithRequest("cancelled");
    await service.from("memberships").delete().eq("tenant_id", TENANT).eq("user_id", HOLDER);
    try {
      expect(await runEmailSend(service, { template: "approval_cancelled", requestId }, TENANT, deps())).toBe("sent");
    } finally {
      await service.from("memberships").insert({ user_id: HOLDER, tenant_id: TENANT, role: "budget_holder" });
    }
    expect((await outbox(requestId))[0]).toMatchObject({ template: "approval_cancelled", to_user_id: HOLDER });
  });

  it("a request from another tenant, or an unknown template, sends nothing", async () => {
    const { requestId } = await invoiceWithRequest();
    expect(await runEmailSend(service, { template: "approval_requested", requestId }, randomUUID(), deps())).toBe("skipped");
    expect(await runEmailSend(service, { template: "budget_holder_invitation", requestId }, TENANT, deps())).toBe("skipped");
    expect(await outbox(requestId)).toEqual([]);
  });
});
