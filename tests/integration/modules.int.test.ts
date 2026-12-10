/*
  Integration test: module entitlements in server code that runs with the service key (and so bypasses the row
  rules): email intake, the undelivered-email check, the worker's job claim, the operator function and the daily
  end-date check. LOCAL database only; fixture payloads; nothing calls Postmark, Xero or a model.
*/
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { handleInboundEmail } from "@/lib/inbound/handler";
import { reconcileUndelivered } from "@/lib/inbound/reconcile";
import { supabaseInboundDeps } from "@/lib/inbound/supabaseDeps";
import { tenantHasModule } from "@/lib/tenancy/tenantHasModule";
import { scheduleDueWork } from "@/lib/jobs/queue";
import { runDeliver } from "@/lib/email/deliver";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const DOMAIN = "inbound.clearpost.example.test";
const ENV = { POSTMARK_INBOUND_USER: "postmark", POSTMARK_INBOUND_PASSWORD: "test-only-password-0123456789", INBOUND_EMAIL_DOMAIN: DOMAIN };
const AUTH = `Basic ${Buffer.from(`${ENV.POSTMARK_INBOUND_USER}:${ENV.POSTMARK_INBOUND_PASSWORD}`).toString("base64")}`;
const sample = readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8");

async function newTenant(label: string, status: "active" | "suspended" | "ended" | null) {
  const id = randomUUID();
  const slug = `int-mod-${label}-${id.slice(0, 8)}`;
  const token = randomUUID().replace(/-/g, "");
  expect((await service.from("tenants").insert({ id, name: `Modules ${label} Ltd`, slug, inbound_token: token })).error).toBeNull();
  if (status) {
    const { error } = await service.rpc("operator_set_entitlement", { p_tenant_slug: slug, p_module: "ap", p_status: status, p_starts_on: null, p_ends_on: null, p_operator: "integration test", p_reason: `Test: ${status}` });
    expect(error).toBeNull();
  }
  return { id, slug, token };
}

const deliver = (token: string, messageId: string) =>
  handleInboundEmail(
    new Request("http://localhost/api/intake/postmark", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: AUTH },
      body: sample.replaceAll("{{TOKEN}}", token).replaceAll("{{MESSAGE_ID}}", messageId),
    }),
    supabaseInboundDeps(service, ENV),
  );

describe("email intake", () => {
  it("stores nothing for an organisation without accounts payable (never had it, suspended, ended), and still answers 200", async () => {
    for (const status of [null, "suspended", "ended"] as const) {
      const t = await newTenant(`intake-${status ?? "none"}`, status);
      const res = await deliver(t.token, `mod-${randomUUID()}`);
      expect(res.status).toBe(200);
      expect((await service.from("invoices").select("id").eq("tenant_id", t.id)).data).toEqual([]);
      expect((await service.from("inbound_messages").select("id").eq("tenant_id", t.id)).data).toEqual([]);
    }
  });
  it("with accounts payable, the same email becomes an invoice (the control)", async () => {
    const t = await newTenant("intake-on", "active");
    expect((await deliver(t.token, `mod-${randomUUID()}`)).status).toBe(200);
    expect((await service.from("invoices").select("id").eq("tenant_id", t.id)).data).toHaveLength(1);
  });
});

describe("the undelivered-email check", () => {
  it("records nothing for an organisation without accounts payable", async () => {
    const t = await newTenant("reconcile", "suspended");
    const fake = (async () =>
      new Response(JSON.stringify({ InboundMessages: [{ MessageID: `pm-${randomUUID()}`, OriginalRecipient: `invoices-${t.token}@${DOMAIN}`, From: "a@b.example.test", Attachments: [] }] }), { status: 200 })) as typeof fetch;
    expect(await reconcileUndelivered(service, { token: "00000000-0000-4000-8000-0000000000fa", domain: DOMAIN, fetchImpl: fake })).toBe(0);
  });
});

describe("the worker", () => {
  it("never claims an accounts payable job for an organisation without the module, and claims it once the module is back", async () => {
    const t = await newTenant("worker", "suspended");
    const key = `mod-held-${randomUUID()}`;
    expect((await service.from("jobs").insert({ tenant_id: t.id, type: "invoice.extract", payload: { invoiceId: randomUUID() }, idempotency_key: key, run_after: "2000-01-01T00:00:00Z" })).error).toBeNull();
    // Claim everything due (other tests' leftovers included), then put back what this test did not create.
    const claim = async () => {
      const { data, error } = await service.rpc("claim_jobs", { p_worker: "modules-int", p_limit: 500 });
      expect(error).toBeNull();
      const rows = (data ?? []) as { id: string; tenant_id: string; idempotency_key: string; attempts: number }[];
      const others = rows.filter((r) => r.idempotency_key !== key);
      for (const r of others) await service.from("jobs").update({ status: "queued", locked_at: null, locked_by: null, attempts: r.attempts - 1 }).eq("id", r.id);
      return rows.some((r) => r.idempotency_key === key);
    };
    expect(await claim()).toBe(false);
    const { error } = await service.rpc("operator_set_entitlement", { p_tenant_slug: t.slug, p_module: "ap", p_status: "active", p_starts_on: null, p_ends_on: null, p_operator: "integration test", p_reason: "Back" });
    expect(error).toBeNull();
    expect(await claim()).toBe(true);
    await service.from("jobs").update({ status: "succeeded", finished_at: new Date().toISOString() }).eq("idempotency_key", key);
  });
});

describe("the operator function and the end date", () => {
  it("cannot be called by a signed-in person, only the server; the server check answers per organisation", async () => {
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error } = await anon.rpc("operator_set_entitlement", { p_tenant_slug: "x", p_module: "ap", p_status: "active", p_starts_on: null, p_ends_on: null, p_operator: "x", p_reason: "x" });
    expect(error?.code).toBe("42501");
    const on = await newTenant("check-on", "active");
    const off = await newTenant("check-off", null);
    expect(await tenantHasModule(service, on.id, "ap")).toBe(true);
    expect(await tenantHasModule(service, off.id, "ap")).toBe(false);
  });
  it("an end date that has passed ends the module on the next run, audited", async () => {
    const t = await newTenant("expiry", "active");
    // Set the end date to yesterday by hand (as an operator might in the SQL editor); the change itself is audited.
    const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    expect((await service.from("module_entitlements").update({ ends_on: yesterday }).eq("tenant_id", t.id)).error).toBeNull();
    const { data: ended, error } = await service.rpc("end_expired_entitlements");
    expect(error).toBeNull();
    expect(ended).toBeGreaterThanOrEqual(1);
    expect(await tenantHasModule(service, t.id, "ap")).toBe(false);
    const { data: trail } = await service.from("invoice_events").select("detail").eq("tenant_id", t.id).eq("event_type", "module.entitlement_changed").order("id");
    expect(trail!.map((e) => (e.detail as { operator: string }).operator)).toEqual(["integration test", "unknown (direct database change)", "Clearpost (end date reached)"]);
  });
});

describe("review Tier 2 (T2.3)", () => {
  it("the scheduler queues no accounts payable work for an organisation without it, but still keeps file retention", async () => {
    const t = await newTenant("sched", "suspended");
    await scheduleDueWork(service);
    const { data: jobs } = await service.from("jobs").select("type").eq("tenant_id", t.id);
    const types = (jobs ?? []).map((j) => j.type);
    expect(types).toContain("invoice.retention");
    expect(types).not.toContain("notify.send");
  });

  it("an accounts payable email already queued is not sent once the module is off; a password reset still is", async () => {
    const t = await newTenant("deliver", "suspended");
    const rows = [
      { tenant_id: t.id, template: "invoice_assigned", to_address: "a@example.test", subject: "s", body_text: "b", state: "queued" },
      { tenant_id: t.id, template: "password_reset", to_address: "b@example.test", subject: "s", body_text: "b", state: "queued" },
    ];
    const { data: inserted, error } = await service.from("email_outbox").insert(rows).select("id, template");
    expect(error).toBeNull();
    const ap = inserted!.find((r) => r.template === "invoice_assigned")!;
    const reset = inserted!.find((r) => r.template === "password_reset")!;
    const sent: string[] = [];
    const fake = (async (_u: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)).To);
      return new Response(JSON.stringify({ ErrorCode: 0, MessageID: randomUUID() }), { status: 200 });
    }) as typeof fetch;
    const config = { token: "00000000-0000-4000-8000-0000000000fa", from: "notifications@example.test", stream: "outbound" };
    expect(await runDeliver(service, ap.id, t.id, { config, fetchImpl: fake })).toBe("skipped");
    expect((await service.from("email_outbox").select("state").eq("id", ap.id).single()).data!.state).toBe("suppressed");
    expect(await runDeliver(service, reset.id, t.id, { config, fetchImpl: fake })).toBe("sent");
    expect(sent).toEqual(["b@example.test"]);
  });
});
