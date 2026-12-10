/*
  Integration test (stage D): notifications and delivery against the LOCAL database, with a fake Postmark
  (nothing here calls Postmark). A fresh tenant with an admin, an approver, a viewer and a budget holder.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { failExhaustedEmail, runDeliver } from "@/lib/email/deliver";
import { failPosting } from "@/modules/ap/pipeline/post";
import { queueNotification, runNotify, type NotifyDeps } from "@/modules/notifications/notify";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

// Postmark settings for this run only (a fake token; deliveries go to a fake fetch).
process.env.EMAIL_TRANSPORT = "postmark";
process.env.POSTMARK_SERVER_TOKEN = "00000000-0000-4000-8000-00000000d00d";
process.env.POSTMARK_FROM_ADDRESS = "notifications@clearpost-int.co.uk";
const CFG = { token: process.env.POSTMARK_SERVER_TOKEN, from: "Clearpost <notifications@clearpost-int.co.uk>", stream: "outbound" };

const BASE = "https://app.clearpost-int.co.uk";
const TENANT = randomUUID();
const run = randomUUID().slice(0, 8);
const users: Record<string, string> = {};
const addresses: Record<string, string> = {};
const roleOf = (id: string) => Object.entries(users).find(([, v]) => v === id)?.[0] ?? null;
const deps: NotifyDeps = { base: BASE, addressOf: async (id) => (roleOf(id) ? addresses[roleOf(id)!] : null) };

async function user(role: "admin" | "approver" | "viewer" | "budget_holder", domain = "clearpost-int.co.uk") {
  const email = `${role}-${run}@${domain}`;
  const { data, error } = await service.auth.admin.createUser({ email, email_confirm: true });
  expect(error).toBeNull();
  users[role] = data.user!.id;
  addresses[role] = email;
  expect((await service.from("memberships").insert({ user_id: data.user!.id, tenant_id: TENANT, role })).error).toBeNull();
}

async function invoice(status = "ready", over: Record<string, unknown> = {}) {
  const id = randomUUID();
  expect((await service.from("invoices").insert({ id, tenant_id: TENANT, source: "upload", status, supplier_name_raw: "Brightwell Packaging Ltd", invoice_number: `BW-${id.slice(0, 5)}`, gross: 1234.56, ...over })).error).toBeNull();
  return id;
}

const outbox = async (template: string) =>
  ((await service.from("email_outbox").select("*").eq("tenant_id", TENANT).eq("template", template).order("created_at")).data ?? []) as Record<string, unknown>[];

beforeAll(async () => {
  expect((await service.from("tenants").insert({ id: TENANT, name: "Notify Test Ltd", slug: `int-notify-${run}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  for (const r of ["admin", "approver", "viewer", "budget_holder"] as const) await user(r);
}, 60_000);

describe("who gets which email", () => {
  it("posting failed: admins and approvers only, once, with the number, supplier and link and nothing else", async () => {
    const inv = await invoice("failed");
    const payload = { kind: "posting_failed", key: `${inv}:1`, invoiceId: inv };
    expect(await runNotify(service, payload, TENANT, deps)).toBe(2);
    expect(await runNotify(service, payload, TENANT, deps)).toBe(2); // run again: recorded once only (dedupe)
    const rows = (await outbox("posting_failed")).filter((r) => r.invoice_id === inv);
    expect(rows.map((r) => r.to_address).sort()).toEqual([addresses.admin, addresses.approver].sort());
    for (const r of rows) {
      expect(r.state).toBe("queued");
      expect(r.link).toBe(`${BASE}/review-queue/${inv}`);
      expect(String(r.body_text)).not.toMatch(/1234|1,234|£/);
      const { count } = await service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("idempotency_key", `email.deliver:${r.id}`);
      expect(count).toBe(1);
    }
  });

  it("someone who turned that kind off gets nothing", async () => {
    expect((await service.from("notification_preferences").insert({ user_id: users.approver, tenant_id: TENANT, kind: "posting_failed", enabled: false })).error).toBeNull();
    const inv = await invoice("failed");
    expect(await runNotify(service, { kind: "posting_failed", key: `${inv}:1`, invoiceId: inv }, TENANT, deps)).toBe(1);
    expect((await outbox("posting_failed")).filter((r) => r.invoice_id === inv).map((r) => r.to_address)).toEqual([addresses.admin]);
  });

  it("assigned: the assignee only, and not when they assigned it to themselves", async () => {
    const inv = await invoice();
    expect(await runNotify(service, { kind: "invoice_assigned", key: `${inv}:a`, invoiceId: inv, assigneeId: users.approver, actorId: users.approver }, TENANT, deps)).toBe(0);
    expect(await runNotify(service, { kind: "invoice_assigned", key: `${inv}:b`, invoiceId: inv, assigneeId: users.approver, actorId: users.admin }, TENANT, deps)).toBe(1);
    expect(await runNotify(service, { kind: "invoice_assigned", key: `${inv}:c`, invoiceId: inv, assigneeId: users.viewer, actorId: users.admin }, TENANT, deps)).toBe(0); // viewers cannot approve
  });

  it("Xero reconnect and bank changes: admins only", async () => {
    expect(await runNotify(service, { kind: "xero_reconnect", key: `conn:${run}` }, TENANT, deps)).toBe(1);
    expect((await outbox("xero_reconnect"))[0]).toMatchObject({ to_address: addresses.admin, link: `${BASE}/connections/xero` });
    const supplier = randomUUID();
    expect((await service.from("suppliers").insert({ id: supplier, tenant_id: TENANT, xero_contact_id: `x-${supplier}`, name: "Calder Freight Ltd" })).error).toBeNull();
    expect(await runNotify(service, { kind: "xero_bank_change", key: `${supplier}:1`, supplierId: supplier }, TENANT, deps)).toBe(1);
    const [bank] = await outbox("xero_bank_change");
    expect(bank).toMatchObject({ to_address: addresses.admin, link: `${BASE}/suppliers` });
    expect(String(bank.subject)).toContain("Calder Freight Ltd");
  });

  it("the digest: counts only, to admins and approvers who want it; nothing when nothing is waiting", async () => {
    const empty = randomUUID();
    expect((await service.from("tenants").insert({ id: empty, name: "Quiet Ltd", slug: `int-quiet-${run}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: empty, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    expect(await runNotify(service, { kind: "approval_digest", key: "2026-12-10" }, empty, deps)).toBe(0);
    await invoice("flagged");
    expect(await runNotify(service, { kind: "approval_digest", key: "2026-12-10" }, TENANT, deps)).toBe(2);
    const [d] = await outbox("approval_digest");
    expect(String(d.subject)).toMatch(/^Notify Test Ltd: \d+ invoices? waiting for approval$/);
    expect(String(d.body_text)).not.toContain("Brightwell");
  });
});

describe("delivery through Postmark (fake)", () => {
  const fake = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  async function queued() {
    const inv = await invoice("failed");
    await runNotify(service, { kind: "posting_failed", key: `${inv}:d`, invoiceId: inv }, TENANT, deps);
    return (await outbox("posting_failed")).filter((r) => r.invoice_id === inv)[0];
  }

  it("sent: the message id is kept, the body and link are cleared", async () => {
    const row = await queued();
    expect(await runDeliver(service, row.id as string, TENANT, { config: CFG, fetchImpl: fake(200, { ErrorCode: 0, MessageID: "pm-int-1" }) })).toBe("sent");
    const { data } = await service.from("email_outbox").select("state, provider_message_id, body_text, link, sent_at, attempts").eq("id", row.id as string).single();
    expect(data).toMatchObject({ state: "sent", provider_message_id: "pm-int-1", body_text: "", link: null, attempts: 1 });
    expect(await runDeliver(service, row.id as string, TENANT, { config: CFG, fetchImpl: fake(500, {}) })).toBe("skipped"); // never twice
  });

  it("a suppressed recipient fails with our reason; a Postmark outage is retried, then marked failed after the last attempt", async () => {
    const a = await queued();
    expect(await runDeliver(service, a.id as string, TENANT, { config: CFG, fetchImpl: fake(422, { ErrorCode: 406, Message: "raw text" }) })).toBe("failed");
    const { data: fa } = await service.from("email_outbox").select("state, error").eq("id", a.id as string).single();
    expect(fa!.state).toBe("failed");
    expect(fa!.error).toContain("Postmark error 406");
    expect(fa!.error).not.toContain("raw text");

    const b = await queued();
    await expect(runDeliver(service, b.id as string, TENANT, { config: CFG, fetchImpl: fake(503, {}) })).rejects.toThrow("Postmark is busy or unavailable");
    const { data: fb } = await service.from("email_outbox").select("state, attempts").eq("id", b.id as string).single();
    expect(fb).toEqual({ state: "queued", attempts: 1 });
    await failExhaustedEmail(service, b.id as string, TENANT);
    expect((await service.from("email_outbox").select("state").eq("id", b.id as string).single()).data!.state).toBe("failed");
  });

  it("reserved test addresses are recorded as suppressed and never queued for delivery", async () => {
    const t = randomUUID();
    expect((await service.from("tenants").insert({ id: t, name: "Reserved Ltd", slug: `int-reserved-${run}` })).error).toBeNull();
    expect((await service.from("module_entitlements").insert({ tenant_id: t, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
    const { data } = await service.auth.admin.createUser({ email: `admin-${run}@reserved.example.com`, email_confirm: true });
    await service.from("memberships").insert({ user_id: data.user!.id, tenant_id: t, role: "admin" });
    const own: NotifyDeps = { base: BASE, addressOf: async () => `admin-${run}@reserved.example.com` };
    expect(await runNotify(service, { kind: "xero_reconnect", key: "r1" }, t, own)).toBe(1);
    const { data: rows } = await service.from("email_outbox").select("id, state").eq("tenant_id", t);
    expect(rows![0].state).toBe("suppressed");
    expect((await service.from("jobs").select("id", { count: "exact", head: true }).eq("idempotency_key", `email.deliver:${rows![0].id}`)).count).toBe(0);
  });
});

describe("the hooks", () => {
  it("a failed posting queues the notification", async () => {
    const inv = await invoice("approved");
    await service.from("xero_postings").insert({ invoice_id: inv, tenant_id: TENANT, state: "posting" });
    await failPosting(service, { id: inv, tenant_id: TENANT }, { code: "account_archived", reason: "The account code is archived in Xero." });
    const { data } = await service.from("jobs").select("type, payload").eq("tenant_id", TENANT).eq("type", "notify.send");
    expect((data ?? []).some((j) => (j.payload as { invoiceId?: string }).invoiceId === inv && (j.payload as { kind?: string }).kind === "posting_failed")).toBe(true);
  });

  it("queueNotification is once-only per key", async () => {
    await queueNotification(service, { tenantId: TENANT, kind: "xero_reconnect", key: `once-${run}` });
    await queueNotification(service, { tenantId: TENANT, kind: "xero_reconnect", key: `once-${run}` });
    expect((await service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("idempotency_key", `notify:xero_reconnect:once-${run}`)).count).toBe(1);
  });
});
