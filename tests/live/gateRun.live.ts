/*
  The Week 3 gate run (docs/week4-plan.md, stage A5): ONE forwarded email, through to ONE draft bill with its
  PDF in the Xero Demo Company, in a single run, with the full audit trail. Then every job is run again and
  the email delivered again: still exactly one bill.

    1. The recorded Postmark payload (tests/fixtures/postmark/inbound-invoice.json), addressed to Hartley &
       Webb's inbound address, carrying a fresh synthetic Brightwell Packaging Ltd. invoice PDF (and the
       payload's logo, which must be ignored), goes through the real inbound handler.
    2. The real worker runs intake, reading (fixture AI: no model is called) and the checks.
    3. A temporary approver, signed in with two-step verification, approves it through approve_invoice
       (the same database function the app uses), which requests posting.
    4. The worker posts it: XERO_POSTING_ENABLED is set in THIS process only, and only a demo company is
       accepted (the tenant's live posting switch is not touched).
    5. Xero is read back (status, type, reference, attachment, total), and the audit trail checked.
    6. Every job is queued again and the email re-delivered; still one bill in Xero.
    7. The temporary approver is removed.

  Safety: stops unless Xero reports IsDemoCompany; stops if any other job is waiting in the local database;
  synthetic documents only; never prints tokens, bank details or response bodies (only the fields below).
  Run with `npm run gate:week3`.
*/
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { totp } from "@/e2e/support/totp";
import { handleInboundEmail, invoiceIdFor } from "@/lib/inbound/handler";
import { supabaseInboundDeps } from "@/lib/inbound/supabaseDeps";
import { runWorker } from "@/lib/jobs/queue";
import { XeroApi } from "@/lib/xero/api";
import { referenceFor } from "@/lib/xero/bill";
import { tokenDeps } from "@/lib/xero/connection";
import { getAccessToken } from "@/lib/xero/tokens";

if (process.env.CLEARPOST_XERO_LIVE_RUN !== "demo-company-only") throw new Error("Run the gate run with npm run gate:week3.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey || !anonKey) throw new Error("The gate run uses the local database only.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = "00000000-0000-4000-8000-000000000001"; // Hartley & Webb (seed), connected to the Demo Company
const OUT = resolve("test-results", "gate-run");
const RUN = new Date().toISOString().replace(/[-:T]/g, "").slice(2, 12);
const NUMBER = `GATE-${RUN}`;
const SUPPLIER = "Brightwell Packaging Ltd.";
const MESSAGE_ID = randomUUID();
const INBOUND_AUTH = { user: "gate-run", password: randomBytes(12).toString("hex") };

// Fixture reading (no model call), this process only.
process.env.AI_PROVIDER = "fixture";
process.env.AI_FIXTURE_INDEX = join(OUT, "index.json");
process.env.APP_BASE_URL = "http://localhost:3000";
delete process.env.XERO_POSTING_ENABLED; // on only for the posting step below

const report: Record<string, unknown> = { run: RUN, invoice_number: NUMBER, supplier: SUPPLIER };
let api: XeroApi;
let invoiceId: string;
let approverId: string | null = null;
let gross: number;
let xeroBillId: string;

async function syntheticInvoice(): Promise<Uint8Array> {
  const date = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const unit = randomInt(2000, 20000) / 100; // a unique amount, so it is never a duplicate of an earlier run
  const net = Math.round(unit * 3 * 100) / 100;
  const vat = Math.round(net * 20) / 100;
  gross = Math.round((net + vat) * 100) / 100;
  const f2 = (n: number) => n.toFixed(2);
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = ["SYNTHETIC TEST DOCUMENT - NOT A REAL INVOICE", "", SUPPLIER, "Unit 4, Test Park, Exampletown XX9 9ZZ", "", `INVOICE ${NUMBER}`, `Date ${date}`, "", `Printed cartons   3 x ${f2(unit)}   ${f2(net)}   VAT 20%`, "", `Net ${f2(net)}`, `VAT ${f2(vat)}`, `Total due ${f2(gross)}`];
  lines.forEach((t, i) => page.drawText(t, { x: 56, y: 790 - i * 20, size: 12, font }));
  const bytes = await doc.save();
  const sha = createHash("sha256").update(bytes).digest("hex");
  const truth = {
    doc_type: "invoice", supplier_name: SUPPLIER, supplier_address: "Unit 4, Test Park, Exampletown XX9 9ZZ", invoice_number: NUMBER, invoice_date: date,
    due_date: null, currency: "GBP", po_number: null, payment_terms: null, vat_number: null, company_number: null, net, vat, gross, bank: null,
    lines: [{ description: "Printed cartons", quantity: 3, unit_amount: unit, vat_rate: 20, net, vat }],
  };
  writeFileSync(join(OUT, "index.json"), JSON.stringify({ [sha]: { id: NUMBER, doc_type: "invoice", truth, nominal: "5010" } }));
  writeFileSync(join(OUT, `${NUMBER}.pdf`), bytes);
  return bytes;
}

async function deliver(payload: string): Promise<number> {
  const req = new Request("http://localhost/api/inbound/postmark", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Basic ${Buffer.from(`${INBOUND_AUTH.user}:${INBOUND_AUTH.password}`).toString("base64")}` },
    body: payload,
  });
  const res = await handleInboundEmail(req, { ...supabaseInboundDeps(service, {}), credentials: INBOUND_AUTH });
  return res.status;
}

/** Fails if any job other than this invoice's is waiting, so the worker never runs anything else. */
async function onlyOurJobs() {
  const { data, error } = await service.from("jobs").select("type, payload, tenant_id").in("status", ["queued", "running"]);
  if (error) throw new Error("Could not list jobs.");
  const others = (data ?? []).filter((j) => (j.payload as { invoiceId?: string } | null)?.invoiceId !== invoiceId);
  if (others.length) throw new Error(`STOP: ${others.length} other job(s) are waiting (${[...new Set(others.map((o) => o.type))].join(", ")}). Nothing else is run.`);
}

async function work(label: string) {
  await onlyOurJobs();
  const { processed } = await runWorker(service, { workerId: `gate-run-${label}`, budgetMs: 120_000 });
  return processed;
}

async function invoice() {
  const { data } = await service.from("invoices").select("status, source, supplier_id, invoice_number, gross, nominal_suggested, xero_invoice_id, error, checks, file_path").eq("id", invoiceId).single();
  return data!;
}

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  const { data: conn } = await service.from("connections").select("id, status, external_org_id").eq("tenant_id", TENANT).eq("provider", "xero").single();
  if (!conn || conn.status !== "connected" || !conn.external_org_id) throw new Error("Hartley & Webb is not connected to Xero.");
  const td = tokenDeps(service);
  api = new XeroApi({ xeroTenantId: conn.external_org_id, getAccessToken: (force) => getAccessToken(conn.id, TENANT, td, force) });
  const org = (await api.get<{ Organisations: Record<string, unknown>[] }>("Organisation"))!.Organisations[0];
  report.organisation = { Name: org.Name, IsDemoCompany: org.IsDemoCompany };
  if (org.IsDemoCompany !== true) throw new Error("STOP: the connected organisation is not a demo company. Nothing was sent.");
  const { data: t } = await service.from("tenants").select("live_posting_enabled").eq("id", TENANT).single();
  report.tenant_live_posting_switch = t!.live_posting_enabled ? "on" : "off";
});

afterAll(async () => {
  delete process.env.XERO_POSTING_ENABLED;
  if (approverId) {
    await service.from("memberships").delete().eq("user_id", approverId);
    const del = await service.auth.admin.deleteUser(approverId);
    if (del.error) {
      // Their approval is on record (and must stay): keep the account but lock it out for good.
      await service.auth.admin.updateUserById(approverId, { ban_duration: "876000h" });
      report.temporary_approver = "membership removed and account banned (kept: their approval is on the audit trail)";
    } else {
      report.temporary_approver = "removed";
    }
  }
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
});

describe("Week 3 gate run: one forwarded email to one draft bill in the Demo Company", () => {
  it("1. the forwarded email is accepted, the PDF stored and the logo ignored", async () => {
    const pdf = await syntheticInvoice();
    const { data: t } = await service.from("tenants").select("inbound_token").eq("id", TENANT).single();
    const sample = JSON.parse(
      readFileSync(join(process.cwd(), "tests", "fixtures", "postmark", "inbound-invoice.json"), "utf8").replaceAll("{{TOKEN}}", t!.inbound_token).replaceAll("{{MESSAGE_ID}}", MESSAGE_ID),
    ) as { Attachments: { Name: string; Content: string; ContentLength: number }[] };
    sample.Attachments[0] = { ...sample.Attachments[0], Name: `${NUMBER}.pdf`, Content: Buffer.from(pdf).toString("base64"), ContentLength: pdf.length };
    const payload = JSON.stringify(sample);
    writeFileSync(join(OUT, "payload.json"), payload);

    expect(await deliver(payload)).toBe(200);
    invoiceId = invoiceIdFor(TENANT, MESSAGE_ID, 0);
    report.invoice_id = invoiceId;
    const { data: msg } = await service.from("inbound_messages").select("status, attachment_count, accepted_count").eq("tenant_id", TENANT).eq("provider_message_id", MESSAGE_ID).single();
    report.inbound_message = msg;
    expect(msg).toMatchObject({ attachment_count: 2, accepted_count: 1 });
    const inv = await invoice();
    expect(inv.source).toBe("email");
    expect(inv.file_path).toBe(`${TENANT}/${invoiceId}`);
  });

  it("2. the worker reads and checks it", async () => {
    report.jobs_run_reading = await work("read");
    const inv = await invoice();
    report.after_checks = { status: inv.status, supplier_linked: !!inv.supplier_id, invoice_number: inv.invoice_number, gross: inv.gross, nominal: inv.nominal_suggested, checks: (inv.checks as { label?: string } | null)?.label ?? null };
    expect(["ready", "needs_review"]).toContain(inv.status);
    expect(inv.invoice_number).toBe(NUMBER);
    expect(Number(inv.gross)).toBe(gross);
    expect(inv.supplier_id).not.toBeNull();
  });

  it("3. a temporary approver with two-step verification approves it, requesting posting", async () => {
    const email = `gate-approver-${RUN}@example.test`;
    const password = randomBytes(18).toString("base64url");
    const { data: created, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: "Gate Run Approver" } });
    if (error || !created.user) throw new Error("Could not create the temporary approver.");
    approverId = created.user.id;
    expect((await service.from("memberships").insert({ user_id: approverId, tenant_id: TENANT, role: "approver" })).error).toBeNull();

    const user = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    expect((await user.auth.signInWithPassword({ email, password })).error).toBeNull();
    const { data: factor, error: eErr } = await user.auth.mfa.enroll({ factorType: "totp", friendlyName: "gate run" });
    if (eErr || !factor) throw new Error("Could not enrol the temporary approver's authenticator.");
    expect((await user.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) })).error).toBeNull();

    const { error: aErr } = await user.rpc("approve_invoice", { p_invoice: invoiceId, p_comment: "Week 3 gate run", p_post: true });
    report.approval = aErr ? `refused: ${aErr.message}` : "approved, posting requested";
    expect(aErr).toBeNull();
    expect((await invoice()).status).toBe("approved");
    await user.auth.signOut();
  });

  it("4. the worker posts it to the Demo Company as a draft bill", async () => {
    process.env.XERO_POSTING_ENABLED = "true";
    try {
      report.jobs_run_posting = await work("post");
    } finally {
      delete process.env.XERO_POSTING_ENABLED;
    }
    const inv = await invoice();
    const { data: post } = await service.from("xero_postings").select("attempt, state, adopted, failure_code").eq("invoice_id", invoiceId).single();
    report.after_posting = { status: inv.status, error: inv.error, posting: post };
    expect(inv.status).toBe("posted");
    expect(inv.xero_invoice_id).toBeTruthy();
    xeroBillId = inv.xero_invoice_id as string;
  });

  it("5. Xero has one draft bill with the PDF; the audit trail is complete", async () => {
    const inv = await invoice();
    const doc = (await api.get<{ Invoices: Record<string, unknown>[] }>(`Invoices/${inv.xero_invoice_id}`))!.Invoices[0];
    report.xero_bill = { Type: doc.Type, Status: doc.Status, InvoiceNumber: doc.InvoiceNumber, Reference: doc.Reference, Total: doc.Total, HasAttachments: doc.HasAttachments, Contact: (doc.Contact as { Name?: string })?.Name };
    expect(doc).toMatchObject({ Type: "ACCPAY", Status: "DRAFT", InvoiceNumber: NUMBER, Reference: referenceFor(invoiceId), HasAttachments: true });
    expect(Number(doc.Total)).toBe(gross);
    const att = (await api.get<{ Attachments: { FileName?: string; MimeType?: string }[] }>(`Invoices/${inv.xero_invoice_id}/Attachments`))!.Attachments;
    report.xero_attachments = att.map((a) => ({ FileName: a.FileName, MimeType: a.MimeType }));
    expect(att.length).toBe(1);

    const { data: events } = await service.from("invoice_events").select("event_type, actor_type").eq("invoice_id", invoiceId).order("created_at").order("id");
    report.audit_trail = (events ?? []).map((e) => `${e.event_type} (${e.actor_type})`);
    const types = (events ?? []).map((e) => e.event_type);
    for (const t of ["invoice.checked", "invoice.approved", "invoice.post_requested", "invoice.posted_to_xero"]) expect(types, t).toContain(t);
  });

  it("6. every job run again, and the email delivered again: still exactly one bill", async () => {
    expect(await deliver(readFileSync(join(OUT, "payload.json"), "utf8"))).toBe(200);
    const again = ["invoice.intake", "invoice.extract", "invoice.check", "invoice.post"].map((type) => ({
      tenant_id: TENANT, type, payload: { invoiceId }, idempotency_key: `${type}:${invoiceId}:gate-rerun-${RUN}`,
    }));
    expect((await service.from("jobs").insert(again)).error).toBeNull();
    process.env.XERO_POSTING_ENABLED = "true";
    try {
      report.jobs_rerun = await work("rerun");
    } finally {
      delete process.env.XERO_POSTING_ENABLED;
    }
    const inv = await invoice();
    const { data: jobs } = await service.from("jobs").select("type, status").contains("payload", { invoiceId }).order("created_at");
    const { count: invoices } = await service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", TENANT).eq("invoice_number", NUMBER);
    const hits = ((await api.get<{ Invoices: { Status?: string }[] }>("Invoices", { query: { where: `Type=="ACCPAY" AND Reference=="${referenceFor(invoiceId)}"` } }))?.Invoices ?? []).filter((d) => d.Status !== "DELETED" && d.Status !== "VOIDED");
    report.after_rerun = { status: inv.status, same_xero_bill: inv.xero_invoice_id === xeroBillId, invoices_in_clearpost: invoices, bills_in_xero_with_this_reference: hits.length, jobs: (jobs ?? []).map((j) => `${j.type}: ${j.status}`) };
    expect(inv.status).toBe("posted");
    expect(inv.xero_invoice_id).toBe(xeroBillId);
    expect(invoices).toBe(1);
    expect(hits.length).toBe(1);
    expect((jobs ?? []).filter((j) => j.status === "dead")).toEqual([]);
  });
});
