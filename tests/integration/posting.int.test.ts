/*
  Integration test: the invoice.post job against the LOCAL database and storage, with an in-memory Xero
  (tests/fakes/fakeXero.ts). Checks what the job saves at each step, the audit trail, waiting for a
  reconnection, failing with a reason, retrying, and two workers posting the same invoice at once.
  Nothing reaches Xero.
*/
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { XeroWaitError } from "@/lib/xero/errors";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { failExhaustedPosting, liveAllowedFor, postingEnabled, runPost } from "@/modules/ap/pipeline/post";
import type { PostJobDeps } from "@/modules/ap/pipeline/post";
import { FakeXero } from "../fakes/fakeXero";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("Integration tests run only against the local Supabase stack. Use npm run test:int.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = randomUUID();
const SUPPLIER = randomUUID();
const PDF = new TextEncoder().encode("%PDF-1.7\n% synthetic test document, no real invoice\n");
const stored: string[] = [];
let xero: FakeXero;
let contactId: string;
let seq = 0;

function deps(over: Partial<PostJobDeps> = {}): PostJobDeps {
  return {
    enabled: true,
    clientFor: () => xero,
    liveAllowed: (on) => liveAllowedFor(on, { NODE_ENV: "test" }),
    baseUrl: "https://app.clearpost.example",
    loadFile: async (path) => {
      const { data, error } = await service.storage.from(INVOICE_BUCKET).download(path);
      if (error || !data) throw new Error("Could not read the stored file.");
      return new Uint8Array(await data.arrayBuffer());
    },
    ...over,
  };
}

/** An approved invoice with posting requested, its stored document, and its queued posting row. */
async function approvedInvoice(over: Record<string, unknown> = {}, lineNominal = "5010"): Promise<string> {
  const id = randomUUID();
  const n = ++seq;
  const path = invoicePath(TENANT, id);
  expect((await service.storage.from(INVOICE_BUCKET).upload(path, PDF, { contentType: "application/pdf" })).error).toBeNull();
  stored.push(path);
  const net = 100 + n;
  const { error } = await service.from("invoices").insert({
    id,
    tenant_id: TENANT,
    source: "upload",
    status: "approved",
    file_path: path,
    supplier_id: SUPPLIER,
    supplier_name_raw: "Brightwell Packaging Ltd",
    invoice_number: `BW-${10_000 + n}`,
    invoice_date: "2026-11-20",
    due_date: "2026-12-20",
    currency: "GBP",
    net,
    vat: net * 0.2,
    gross: net * 1.2,
    nominal_suggested: "5010",
    tax_type_suggested: "INPUT2",
    checked_at: new Date().toISOString(),
    approved_at: new Date().toISOString(),
    post_requested_at: new Date().toISOString(),
    ...over,
  });
  expect(error).toBeNull();
  expect((await service.from("invoice_lines").insert({ tenant_id: TENANT, invoice_id: id, line_no: 1, description: "Corrugated boxes", quantity: 1, unit_amount: net, net, vat: net * 0.2, nominal: lineNominal, tax_type: "INPUT2" })).error).toBeNull();
  expect((await service.from("xero_postings").insert({ invoice_id: id, tenant_id: TENANT })).error).toBeNull();
  return id;
}

async function state(id: string) {
  const [{ data: inv }, { data: post }, { data: events }] = await Promise.all([
    service.from("invoices").select("status, error, xero_invoice_id, posted_at").eq("id", id).single(),
    service.from("xero_postings").select("attempt, state, xero_document_id, adopted, failure_code, failure_reason, xero_message").eq("invoice_id", id).single(),
    service.from("invoice_events").select("event_type, detail").eq("invoice_id", id).order("id"),
  ]);
  return { inv: inv!, post: post!, events: (events ?? []) as { event_type: string; detail: Record<string, unknown> }[] };
}

/** What retry_posting does, as the server (the function itself is covered by the database tests). */
async function retry(id: string) {
  const { data } = await service.from("xero_postings").select("attempt").eq("invoice_id", id).single();
  await service.from("xero_postings").update({ attempt: data!.attempt + 1, state: "queued", failure_code: null, failure_reason: null, xero_message: null }).eq("invoice_id", id);
  await service.from("invoices").update({ status: "approved", error: null }).eq("id", id);
}

beforeAll(async () => {
  xero = new FakeXero();
  contactId = xero.addContact();
  expect((await service.from("tenants").insert({ id: TENANT, name: "Posting Test Ltd", slug: `int-posting-${TENANT.slice(0, 8)}` })).error).toBeNull();
  expect((await service.from("module_entitlements").insert({ tenant_id: TENANT, module_key: "ap" })).error).toBeNull(); // granted explicitly (0047)
  expect((await service.from("suppliers").insert({ id: SUPPLIER, tenant_id: TENANT, xero_contact_id: contactId, name: "Brightwell Packaging Ltd" })).error).toBeNull();
  expect((await service.from("connections").insert({ tenant_id: TENANT, provider: "xero", external_org_id: randomUUID(), external_org_name: "Demo Company (UK)", status: "connected" })).error).toBeNull();
});

afterAll(async () => {
  if (stored.length) await service.storage.from(INVOICE_BUCKET).remove(stored);
  // The tenant itself stays (its audit events are append-only), but its pretend Xero connection must go:
  // left behind, it counts towards the connection limit and the scheduler tries to sync it.
  await service.from("connections").delete().eq("tenant_id", TENANT);
});

describe("invoice.post job", () => {
  it("posts a draft bill with its document, saving each step and the audit trail", async () => {
    const id = await approvedInvoice();
    await runPost(service, id, TENANT, deps());
    const s = await state(id);
    const doc = xero.invoices.find((d) => d.Reference === `Clearpost ${id}`)!;
    expect(s.inv).toMatchObject({ status: "posted", error: null, xero_invoice_id: doc.InvoiceID });
    expect(s.inv.posted_at).not.toBeNull();
    expect(s.post).toMatchObject({ state: "done", xero_document_id: doc.InvoiceID, adopted: false, failure_code: null });
    expect(doc).toMatchObject({ Status: "DRAFT", Url: `https://app.clearpost.example/review-queue/${id}`, Attachments: [expect.stringMatching(/^BW-\d+\.pdf$/)] });
    expect(s.events.map((e) => e.event_type)).toEqual(["invoice.xero_draft_created", "invoice.attachment_added", "invoice.posted_to_xero"]);
  });

  it("two workers posting the same invoice at once create exactly one bill", async () => {
    const id = await approvedInvoice();
    xero.latencyMs = 20;
    try {
      await Promise.all([runPost(service, id, TENANT, deps()), runPost(service, id, TENANT, deps())]);
    } finally {
      xero.latencyMs = 0;
    }
    expect(xero.invoices.filter((d) => d.Reference === `Clearpost ${id}`)).toHaveLength(1);
    expect((await state(id)).inv.status).toBe("posted");
  });

  it("the answer from Xero is lost: the job's retry adopts the bill Xero made, and never makes a second", async () => {
    const id = await approvedInvoice();
    xero.faults.push({ on: "create", kind: "lost_response" });
    await expect(runPost(service, id, TENANT, deps())).rejects.toThrow(/Could not reach Xero/);
    expect((await state(id)).inv.status).toBe("posting"); // the job is retried by the worker
    await runPost(service, id, TENANT, deps());
    const s = await state(id);
    expect(s.inv.status).toBe("posted");
    expect(s.post.adopted).toBe(true);
    expect(s.events.map((e) => e.event_type)).toContain("invoice.xero_draft_adopted");
    expect(xero.invoices.filter((d) => d.Reference === `Clearpost ${id}`)).toHaveLength(1);
  });

  it("a problem a person must fix: failed with a plain reason; Xero's text kept apart and never in the audit trail", async () => {
    xero.accounts.push({ Code: "7650", Status: "ARCHIVED" });
    const id = await approvedInvoice({}, "7650");
    await runPost(service, id, TENANT, deps());
    let s = await state(id);
    expect(s.inv.status).toBe("failed");
    expect(s.inv.error).toMatch(/7650 is archived in Xero/);
    expect(s.post).toMatchObject({ state: "failed", failure_code: "account_archived" });
    const failedEvent = s.events.find((e) => e.event_type === "invoice.posting_failed")!;
    expect(failedEvent.detail).toMatchObject({ code: "account_archived", xero_message: false });
    expect(xero.invoices.filter((d) => d.Reference === `Clearpost ${id}`)).toHaveLength(0);

    // A job that runs again while failed does nothing; a person's retry, after restoring the account in Xero, posts it.
    await runPost(service, id, TENANT, deps());
    expect((await state(id)).inv.status).toBe("failed");
    xero.accounts.find((a) => a.Code === "7650")!.Status = "ACTIVE";
    await retry(id);
    await runPost(service, id, TENANT, deps());
    s = await state(id);
    expect(s.inv.status).toBe("posted");
    expect(s.post.attempt).toBe(2);
  });

  it("Xero's validation text is stored for admins and approvers, capped at 300 characters, and not in the event", async () => {
    const id = await approvedInvoice();
    xero.faults.push({ on: "create", kind: "validation", message: `Something Xero did not like. ${"x".repeat(400)}` });
    await runPost(service, id, TENANT, deps());
    const s = await state(id);
    expect(s.post).toMatchObject({ failure_code: "rejected" });
    expect(s.post.xero_message).toHaveLength(300);
    const failedEvent = s.events.find((e) => e.event_type === "invoice.posting_failed")!;
    expect(JSON.stringify(failedEvent.detail)).not.toMatch(/Something Xero did not like/);
    expect(failedEvent.detail.xero_message).toBe(true);
  });

  it("total mismatch keeps the draft and its id; after correcting it in Xero, a retry finishes with the same draft", async () => {
    const id = await approvedInvoice();
    xero.totalDrift = 0.02;
    try {
      await runPost(service, id, TENANT, deps());
    } finally {
      xero.totalDrift = 0;
    }
    let s = await state(id);
    const doc = xero.invoices.find((d) => d.Reference === `Clearpost ${id}`)!;
    expect(s.inv).toMatchObject({ status: "failed", xero_invoice_id: doc.InvoiceID });
    expect(s.post).toMatchObject({ failure_code: "total_mismatch", xero_document_id: doc.InvoiceID });
    expect(doc.Attachments).toEqual([]);

    doc.Total = Math.round((doc.Total - 0.02) * 100) / 100; // corrected in Xero
    await retry(id);
    await runPost(service, id, TENANT, deps());
    s = await state(id);
    expect(s.inv.status).toBe("posted");
    expect(xero.invoices.filter((d) => d.Reference === `Clearpost ${id}`)).toHaveLength(1);
    expect(doc.Attachments).toHaveLength(1);
  });

  it("refuses an organisation that is not a demo company, and live posting is allowed only in production", async () => {
    const id = await approvedInvoice();
    xero.org.IsDemoCompany = false;
    try {
      await runPost(service, id, TENANT, deps());
    } finally {
      xero.org.IsDemoCompany = true;
    }
    expect((await state(id)).post.failure_code).toBe("not_demo");
    // Live posting needs the tenant's operator-set switch AND a production server.
    expect(liveAllowedFor(true, { NODE_ENV: "development" })).toBe(false);
    // Staging runs with NODE_ENV=production too: only CLEARPOST_ENV=production counts.
    expect(liveAllowedFor(true, { NODE_ENV: "production" })).toBe(false);
    expect(liveAllowedFor(true, { NODE_ENV: "production", CLEARPOST_ENV: "staging" })).toBe(false);
    expect(liveAllowedFor(false, { NODE_ENV: "production", CLEARPOST_ENV: "production" })).toBe(false);
    expect(liveAllowedFor(true, { NODE_ENV: "production", CLEARPOST_ENV: "production" })).toBe(true);
    // Even with the switch on, this (non-production) run still refused the non-demo organisation above.
    await service.from("tenants").update({ live_posting_enabled: true }).eq("id", TENANT);
    try {
      const id2 = await approvedInvoice();
      xero.org.IsDemoCompany = false;
      try {
        await runPost(service, id2, TENANT, deps());
      } finally {
        xero.org.IsDemoCompany = true;
      }
      expect((await state(id2)).post.failure_code).toBe("not_demo");
      // In production with the switch on, the same posting goes through.
      const id3 = await approvedInvoice();
      xero.org.IsDemoCompany = false;
      try {
        await runPost(service, id3, TENANT, deps({ liveAllowed: (on) => liveAllowedFor(on, { NODE_ENV: "production", CLEARPOST_ENV: "production" }) }));
      } finally {
        xero.org.IsDemoCompany = true;
      }
      expect((await state(id3)).inv.status).toBe("posted");
    } finally {
      await service.from("tenants").update({ live_posting_enabled: false }).eq("id", TENANT);
    }
  });

  it("Xero needs reconnecting: the job waits (no attempt used), says why once, and continues after reconnection", async () => {
    const id = await approvedInvoice();
    await service.from("connections").update({ status: "needs_reauth" }).eq("tenant_id", TENANT);
    try {
      await expect(runPost(service, id, TENANT, deps())).rejects.toBeInstanceOf(XeroWaitError);
      await expect(runPost(service, id, TENANT, deps())).rejects.toBeInstanceOf(XeroWaitError);
      const s = await state(id);
      expect(s.inv).toMatchObject({ status: "approved", error: expect.stringMatching(/reconnect Xero/) });
      expect(s.events.filter((e) => e.event_type === "invoice.posting_waiting")).toHaveLength(1);
    } finally {
      await service.from("connections").update({ status: "connected" }).eq("tenant_id", TENANT);
    }
    await runPost(service, id, TENANT, deps());
    expect((await state(id)).inv).toMatchObject({ status: "posted", error: null });
  });

  it("a supplier whose contact no longer exists in Xero fails with a reason and creates nothing", async () => {
    const id = await approvedInvoice();
    await service.from("suppliers").update({ xero_contact_id: randomUUID() }).eq("id", SUPPLIER);
    try {
      const before = xero.calls.length;
      await runPost(service, id, TENANT, deps());
      expect(xero.calls.slice(before).filter((c) => c.method === "PUT")).toHaveLength(0);
    } finally {
      await service.from("suppliers").update({ xero_contact_id: contactId }).eq("id", SUPPLIER);
    }
    const s = await state(id);
    expect(s.post.failure_code).toBe("contact_missing");
    expect(s.inv.error).toMatch(/Create the contact in Xero/);
  });

  it("a posting job that ran out of attempts fails the invoice so a person can retry; a posted one is left alone", async () => {
    const id = await approvedInvoice();
    await service.from("invoices").update({ status: "posting" }).eq("id", id);
    await failExhaustedPosting(service, id, TENANT);
    const s = await state(id);
    expect(s.inv).toMatchObject({ status: "failed", error: expect.stringMatching(/several attempts/) });
    expect(s.post.failure_code).toBe("retries_exhausted");

    const done = await approvedInvoice();
    await runPost(service, done, TENANT, deps());
    await failExhaustedPosting(service, done, TENANT);
    expect((await state(done)).inv.status).toBe("posted");
  });

  it("with posting switched off on the server, the job waits, sends nothing and says why", async () => {
    const id = await approvedInvoice();
    const before = xero.calls.length;
    await expect(runPost(service, id, TENANT, deps({ enabled: false }))).rejects.toBeInstanceOf(XeroWaitError);
    expect(xero.calls.length).toBe(before);
    expect((await state(id)).inv).toMatchObject({ status: "approved", error: expect.stringMatching(/switched off/) });
    expect(postingEnabled({})).toBe(false);
    expect(postingEnabled({ XERO_POSTING_ENABLED: "true" })).toBe(true);
  });

  it("an invoice sent back or rejected before the job runs is not posted", async () => {
    const id = await approvedInvoice();
    await service.from("invoices").update({ status: "needs_review", approved_at: null, post_requested_at: null }).eq("id", id);
    const before = xero.calls.length;
    await runPost(service, id, TENANT, deps());
    expect(xero.calls.length).toBe(before);
    expect((await state(id)).inv.status).toBe("needs_review");
  });
});

describe("review Tier 2 (T2.9)", () => {
  it("an approved invoice with no currency stops with a plain reason instead of crashing the job", async () => {
    const id = await approvedInvoice({ currency: null });
    await runPost(service, id, TENANT, deps());
    const { inv, post } = await state(id);
    expect(inv.status).toBe("failed");
    expect(post.failure_code).toBe("incomplete");
    expect(post.failure_reason).toContain("currency");
  });
});
