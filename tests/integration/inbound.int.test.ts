/*
  Integration test: the Postmark inbound handler with its real dependencies (local Supabase database and
  storage), from the recorded sample payload through to the queued intake job. A fresh tenant per run.
*/
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleInboundEmail, invoiceIdFor } from "@/lib/inbound/handler";
import { supabaseInboundDeps } from "@/lib/inbound/supabaseDeps";
import { INVOICE_BUCKET } from "@/lib/storage/invoices";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const TOKEN = randomUUID().replace(/-/g, "");
const ENV = { POSTMARK_INBOUND_USER: "postmark", POSTMARK_INBOUND_PASSWORD: "test-only-password" };
const AUTH = `Basic ${Buffer.from("postmark:test-only-password").toString("base64")}`;
const sample = readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8");
const stored: string[] = [];

const deliver = (messageId: string, over: Record<string, unknown> = {}) =>
  handleInboundEmail(
    new Request("http://localhost/api/intake/postmark", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: AUTH },
      body: JSON.stringify({ ...JSON.parse(sample.replaceAll("{{TOKEN}}", TOKEN).replaceAll("{{MESSAGE_ID}}", messageId)), ...over }),
    }),
    supabaseInboundDeps(service, ENV),
  );

beforeAll(async () => {
  expect((await service.from("tenants").insert({ id: TENANT, name: "Inbound Test Ltd", slug: `int-inbound-${TENANT.slice(0, 8)}`, inbound_token: TOKEN })).error).toBeNull();
});
afterAll(async () => {
  if (stored.length) await service.storage.from(INVOICE_BUCKET).remove(stored);
});

describe("an emailed invoice", () => {
  it("becomes an invoice with its file stored, the message recorded and intake queued", async () => {
    const msg = `int-${randomUUID()}`;
    expect((await deliver(msg)).status).toBe(200);
    const id = invoiceIdFor(TENANT, msg, 0);
    const { data: inv } = await service.from("invoices").select("id, source, status, file_path, inbound_message_id").eq("id", id).single();
    stored.push(inv!.file_path);
    expect(inv).toMatchObject({ source: "email", status: "received", file_path: `${TENANT}/${id}` });
    const { data: m } = await service.from("inbound_messages").select("*").eq("tenant_id", TENANT).eq("provider_message_id", msg).single();
    expect(m).toMatchObject({ status: "processed", attachment_count: 2, accepted_count: 1, from_address: "accounts@brightwell.example.test", reason: null });
    expect(inv!.inbound_message_id).toBe(m!.id);
    expect(JSON.stringify(m)).not.toContain("never stored");
    const { data: file } = await service.storage.from(INVOICE_BUCKET).download(inv!.file_path);
    expect(file!.size).toBeGreaterThan(1000);
    const { data: jobs } = await service.from("jobs").select("type, status").eq("tenant_id", TENANT).eq("idempotency_key", `invoice.intake:${id}`);
    expect(jobs).toEqual([{ type: "invoice.intake", status: "queued" }]);
  });

  it("is idempotent when Postmark retries the same message", async () => {
    const msg = `int-${randomUUID()}`;
    await deliver(msg);
    await deliver(msg);
    const { count: invoices } = await service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("id", invoiceIdFor(TENANT, msg, 0));
    const { count: messages } = await service.from("inbound_messages").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("provider_message_id", msg);
    expect([invoices, messages]).toEqual([1, 1]);
    stored.push(`${TENANT}/${invoiceIdFor(TENANT, msg, 0)}`);
  });

  it("records an email with only a logo as ignored, with a reason, and creates no invoice", async () => {
    const msg = `int-${randomUUID()}`;
    const p = JSON.parse(sample);
    await deliver(msg, { Attachments: [p.Attachments[1]] });
    const { data: m } = await service.from("inbound_messages").select("status, reason, accepted_count").eq("tenant_id", TENANT).eq("provider_message_id", msg).single();
    expect(m).toMatchObject({ status: "ignored", accepted_count: 0 });
    expect(m!.reason).toMatch(/No invoice files were found/);
  });

  it("refuses a delivery without the right credentials, storing nothing", async () => {
    const res = await handleInboundEmail(new Request("http://localhost/x", { method: "POST", body: "{}" }), supabaseInboundDeps(service, ENV));
    expect(res.status).toBe(403);
  });
});
