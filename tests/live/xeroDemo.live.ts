/*
  LIVE check against the Xero Demo Company (docs/week3-plan.md, section 5, and the founder's additions of
  2026-12-01). Runs the real posting job (modules/ap/pipeline/post.ts) with the real Xero client, through the
  connection stored in the LOCAL database for the seed tenant Hartley & Webb.

    A. one bill (two lines whose printed VAT differs from Xero's own rounding: per-line TaxAmount);
       then read it back: Reference, Url (a localhost address), TaxAmount per line, attachment;
       then search by Reference straight away (does it persist, and is it searchable?)
    B. one supplier credit note
    C. one retried post: the job is killed after Xero creates the bill, then re-run; exactly one bill
    D. one rejected post: an archived account, refused by our check before sending; and the same bill sent
       to Xero directly, to record Xero's own wording and how it is classified

  Safety: refuses unless Xero reports IsDemoCompany; live posting stays off for any other organisation
  (allowLive is false); at most 6 documents created and 150 Xero calls; synthetic PDFs only; never prints
  tokens or response bodies (only the fields listed below). Run with `npm run xero:live`.
*/
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { XeroApi } from "@/lib/xero/api";
import { referenceFor } from "@/lib/xero/bill";
import { tokenDeps } from "@/lib/xero/connection";
import { TransientXeroError } from "@/lib/xero/errors";
import type { XeroClient } from "@/lib/xero/posting";
import { REFERENCE_SEARCH_CONFIRMED } from "@/lib/xero/posting";
import { getAccessToken } from "@/lib/xero/tokens";
import { INVOICE_BUCKET, invoicePath } from "@/lib/storage/invoices";
import { runPost } from "@/modules/ap/pipeline/post";
import type { PostJobDeps } from "@/modules/ap/pipeline/post";

if (process.env.CLEARPOST_XERO_LIVE_RUN !== "demo-company-only") throw new Error("Run the live check with npm run xero:live.");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.startsWith("http://127.0.0.1") || !serviceKey) throw new Error("The live check uses the local database only.");
const service = createClient(url, serviceKey, { auth: { persistSession: false } });

const TENANT = "00000000-0000-4000-8000-000000000001"; // Hartley & Webb (seed), connected to the Demo Company
const BASE_URL = "http://localhost:3000";
const MAX_CREATES = 6;
const MAX_CALLS = 150;
const RUN = new Date().toISOString().replace(/[-:T]/g, "").slice(2, 12); // yymmddhhmm
const TODAY = new Date().toISOString().slice(0, 10);
/** LIVE_ONLY=A,C,D runs only those scenarios (to repeat some without creating more documents than needed). */
const ONLY = process.env.LIVE_ONLY ? process.env.LIVE_ONLY.split(",") : null;
const scenario = (letter: string) => (ONLY && !ONLY.includes(letter) ? it.skip : it);

const report: Record<string, unknown> = { run: RUN, date: TODAY };
const stored: string[] = [];
let api: XeroApi;
let suppliers: { brightwell: { id: string; contact: string }; calder: { id: string; contact: string } };

/** The real client, with a hard cap, and the ability to lose the answer to one create (scenario C). */
class CappedClient implements XeroClient {
  creates = 0;
  calls = 0;
  loseNextCreateResponse = false;
  constructor(private readonly inner: XeroApi) {}
  private count() {
    if (++this.calls > MAX_CALLS) throw new Error(`Live check stopped: more than ${MAX_CALLS} Xero calls.`);
  }
  get<T>(path: string, options?: { query?: Record<string, string | number | boolean | undefined> }) {
    this.count();
    return this.inner.get<T>(path, options);
  }
  async putJson<T>(path: string, json: unknown, options?: { query?: Record<string, string | number | boolean | undefined>; idempotencyKey?: string }) {
    this.count();
    if (++this.creates > MAX_CREATES) throw new Error(`Live check stopped: more than ${MAX_CREATES} documents.`);
    const res = await this.inner.putJson<T>(path, json, options);
    if (this.loseNextCreateResponse) {
      this.loseNextCreateResponse = false;
      throw new TransientXeroError("Simulated: the job was killed after Xero created the document.");
    }
    return res;
  }
  putBytes<T>(path: string, bytes: Uint8Array, contentType: string, options?: { idempotencyKey?: string }) {
    this.count();
    return this.inner.putBytes<T>(path, bytes, contentType, options);
  }
}
let client: CappedClient;

function deps(): PostJobDeps {
  return {
    enabled: true, // this script only; the app's XERO_POSTING_ENABLED stays off
    clientFor: () => client,
    liveAllowed: () => false, // a non-demo organisation is refused, whatever the tenant's switch
    baseUrl: BASE_URL,
    loadFile: async (path) => {
      const { data, error } = await service.storage.from(INVOICE_BUCKET).download(path);
      if (error || !data) throw new Error("Could not read the stored file.");
      return new Uint8Array(await data.arrayBuffer());
    },
  };
}

async function syntheticPdf(title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("SYNTHETIC TEST DOCUMENT - NOT A REAL INVOICE", { x: 50, y: 780, size: 14, font });
  page.drawText(title, { x: 50, y: 750, size: 12, font });
  return doc.save();
}

type Line = { description: string; net: number; vat: number; nominal?: string };

/** An approved invoice ready for the posting job: stored PDF, lines and a queued posting row (no job). */
async function approved(opts: { suffix: string; supplier: { id: string }; name: string; docType?: "invoice" | "credit_note"; lines: Line[] }): Promise<{ id: string; number: string; gross: number }> {
  const id = randomUUID();
  const number = `CP-LIVE-${RUN}-${opts.suffix}`;
  const net = Math.round(opts.lines.reduce((s, l) => s + l.net, 0) * 100) / 100;
  const vat = Math.round(opts.lines.reduce((s, l) => s + l.vat, 0) * 100) / 100;
  const gross = Math.round((net + vat) * 100) / 100;
  const path = invoicePath(TENANT, id);
  const up = await service.storage.from(INVOICE_BUCKET).upload(path, await syntheticPdf(`${number} ${opts.name}`), { contentType: "application/pdf" });
  if (up.error) throw new Error("Could not store the synthetic PDF.");
  stored.push(path);
  const now = new Date().toISOString();
  const { error } = await service.from("invoices").insert({
    id,
    tenant_id: TENANT,
    source: "upload",
    status: "approved",
    doc_type: opts.docType ?? "invoice",
    file_path: path,
    supplier_id: opts.supplier.id,
    supplier_name_raw: opts.name,
    invoice_number: number,
    invoice_date: TODAY,
    due_date: opts.docType === "credit_note" ? null : TODAY,
    currency: "GBP",
    net,
    vat,
    gross,
    nominal_suggested: "5010",
    tax_type_suggested: "INPUT2",
    checks: { results: [], label: "Live Xero check (synthetic)" },
    checked_at: now,
    approved_at: now,
    post_requested_at: now,
  });
  if (error) throw new Error(`Could not create the test invoice (database code ${error.code}).`);
  const { error: lErr } = await service.from("invoice_lines").insert(
    opts.lines.map((l, i) => ({ tenant_id: TENANT, invoice_id: id, line_no: i + 1, description: l.description, quantity: 1, unit_amount: l.net, net: l.net, vat: l.vat, nominal: l.nominal ?? "5010", tax_type: "INPUT2" })),
  );
  if (lErr) throw new Error("Could not create the test lines.");
  const { error: pErr } = await service.from("xero_postings").insert({ invoice_id: id, tenant_id: TENANT });
  if (pErr) throw new Error("Could not create the posting row.");
  return { id, number, gross };
}

async function outcome(id: string) {
  const [{ data: inv }, { data: post }, { data: events }] = await Promise.all([
    service.from("invoices").select("status, error, xero_invoice_id").eq("id", id).single(),
    service.from("xero_postings").select("attempt, state, xero_document_id, adopted, failure_code, failure_reason, xero_message").eq("invoice_id", id).single(),
    service.from("invoice_events").select("event_type").eq("invoice_id", id).order("id"),
  ]);
  return { status: inv!.status, error: inv!.error, xeroId: inv!.xero_invoice_id, posting: post!, events: (events ?? []).map((e) => e.event_type) };
}

type XDoc = Record<string, unknown> & { LineItems?: { TaxAmount?: number; LineAmount?: number; AccountCode?: string; TaxType?: string }[] };

/** The fields the report needs from a document, nothing else. */
function summarise(doc: XDoc | undefined) {
  if (!doc) return null;
  return {
    Type: doc.Type,
    Status: doc.Status,
    Number: doc.InvoiceNumber ?? doc.CreditNoteNumber,
    Reference: doc.Reference ?? "(absent)",
    Url: doc.Url ?? "(absent)",
    SubTotal: doc.SubTotal,
    TotalTax: doc.TotalTax,
    Total: doc.Total,
    HasAttachments: doc.HasAttachments,
    LineTaxAmounts: (doc.LineItems ?? []).map((l) => l.TaxAmount),
    LineAccounts: (doc.LineItems ?? []).map((l) => `${l.AccountCode}/${l.TaxType}`),
  };
}

beforeAll(async () => {
  const { data: conn, error } = await service.from("connections").select("id, status, external_org_id").eq("tenant_id", TENANT).eq("provider", "xero").single();
  if (error || !conn || conn.status !== "connected" || !conn.external_org_id) throw new Error("Hartley & Webb is not connected to Xero.");
  const td = tokenDeps(service);
  api = new XeroApi({ xeroTenantId: conn.external_org_id, getAccessToken: (force) => getAccessToken(conn.id, TENANT, td, force) });
  client = new CappedClient(api);

  const org = (await client.get<{ Organisations: Record<string, unknown>[] }>("Organisation"))!.Organisations[0];
  report.organisation = { Name: org.Name, IsDemoCompany: org.IsDemoCompany, Class: org.Class, BaseCurrency: org.BaseCurrency, PeriodLockDate: org.PeriodLockDate ?? null, EndOfYearLockDate: org.EndOfYearLockDate ?? null };
  if (org.IsDemoCompany !== true) throw new Error("STOP: the connected organisation is not a demo company. Nothing was posted.");

  const { data: sup } = await service.from("suppliers").select("id, name, xero_contact_id").eq("tenant_id", TENANT).or("name.ilike.Brightwell%,name.ilike.Calder%");
  const b = (sup ?? []).find((s) => s.name.startsWith("Brightwell"));
  const c = (sup ?? []).find((s) => s.name.startsWith("Calder"));
  if (!b || !c) throw new Error("The Demo Company test contacts have not been synced.");
  suppliers = { brightwell: { id: b.id, contact: b.xero_contact_id }, calder: { id: c.id, contact: c.xero_contact_id } };
});

afterAll(() => {
  report.xeroCalls = client?.calls;
  report.documentsCreatedOrAttempted = client?.creates;
  report.rateRemaining = api?.rate;
  mkdirSync("evals/reports", { recursive: true });
  const file = `evals/reports/xero-live-${RUN}.json`;
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`\n===== LIVE XERO DEMO COMPANY REPORT (${file}) =====\n${JSON.stringify(report, null, 2)}`);
});

describe("live Demo Company", () => {
  scenario("A")("A. a bill: posted as a draft with the PDF; Reference, Url and per-line TaxAmount read back; Reference searched", async () => {
    // 20% of 33.33 is 6.666: the supplier printed 6.66 on one line and 6.67 on the other (13.33 in all).
    const inv = await approved({
      suffix: "A",
      supplier: suppliers.brightwell,
      name: "Brightwell Packaging Ltd",
      lines: [
        { description: "Corrugated boxes (synthetic)", net: 33.33, vat: 6.66 },
        { description: "Pallet wrap (synthetic)", net: 33.33, vat: 6.67 },
      ],
    });
    await runPost(service, inv.id, TENANT, deps());
    const out = await outcome(inv.id);
    const r: Record<string, unknown> = { invoice: inv.number, expectedTotal: inv.gross, outcome: { status: out.status, state: out.posting.state, failure: out.posting.failure_code, xeroMessage: out.posting.xero_message }, events: out.events };
    report.A_bill = r;
    if (out.xeroId) {
      const doc = (await client.get<{ Invoices: XDoc[] }>(`Invoices/${out.xeroId}`))!.Invoices[0];
      r.readBack = summarise(doc);
      const att = await client.get<{ Attachments: { FileName: string; MimeType: string; ContentLength: number }[] }>(`Invoices/${out.xeroId}/Attachments`);
      r.attachments = (att?.Attachments ?? []).map((a) => ({ FileName: a.FileName, MimeType: a.MimeType, ContentLength: a.ContentLength }));
      // Reference: does it persist, and is it searchable straight after creation?
      const byRef = (await client.get<{ Invoices: XDoc[] }>("Invoices", { query: { where: `Type=="ACCPAY" AND Reference=="${referenceFor(inv.id)}"` } }))?.Invoices ?? [];
      r.referenceSearch = { where: `Type=="ACCPAY" AND Reference=="${referenceFor(inv.id)}"`, results: byRef.length, sameDocument: byRef.some((d) => d.InvoiceID === out.xeroId) };
    }
    expect(out.status).toBe("posted");
  });

  scenario("B")("B. a supplier credit note", async () => {
    const inv = await approved({ suffix: "B", supplier: suppliers.calder, name: "Calder Valley Energy", docType: "credit_note", lines: [{ description: "Meter reading correction (synthetic)", net: 50, vat: 10 }] });
    await runPost(service, inv.id, TENANT, deps());
    const out = await outcome(inv.id);
    const r: Record<string, unknown> = { invoice: inv.number, expectedTotal: inv.gross, outcome: { status: out.status, state: out.posting.state, failure: out.posting.failure_code, xeroMessage: out.posting.xero_message }, events: out.events };
    report.B_credit_note = r;
    if (out.xeroId) {
      r.readBack = summarise((await client.get<{ CreditNotes: XDoc[] }>(`CreditNotes/${out.xeroId}`))!.CreditNotes[0]);
      const att = await client.get<{ Attachments: { FileName: string }[] }>(`CreditNotes/${out.xeroId}/Attachments`);
      r.attachments = (att?.Attachments ?? []).map((a) => a.FileName);
    }
    expect(out.status).toBe("posted");
  });

  scenario("C")("C. a retried post: killed after Xero created the bill, re-run, exactly one bill", async () => {
    const inv = await approved({ suffix: "C", supplier: suppliers.brightwell, name: "Brightwell Packaging Ltd", lines: [{ description: "Void fill (synthetic)", net: 120, vat: 24 }] });
    client.loseNextCreateResponse = true;
    let firstRun = "completed";
    try {
      await runPost(service, inv.id, TENANT, deps());
    } catch (err) {
      firstRun = err instanceof Error ? err.message : "error";
    } finally {
      client.loseNextCreateResponse = false; // never carried over to another scenario
    }
    const mid = await outcome(inv.id);
    await runPost(service, inv.id, TENANT, deps()); // the worker's retry of the same job
    const out = await outcome(inv.id);
    const [y, m, d] = TODAY.split("-").map(Number);
    const same = ((await client.get<{ Invoices: XDoc[] }>("Invoices", { query: { where: `Type=="ACCPAY" AND Contact.ContactID==guid("${suppliers.brightwell.contact}") AND Date==DateTime(${y}, ${m}, ${d})` } }))?.Invoices ?? []).filter(
      (doc) => doc.InvoiceNumber === inv.number && doc.Status !== "DELETED" && doc.Status !== "VOIDED",
    );
    report.C_retried = {
      invoice: inv.number,
      firstRun,
      afterFirstRun: { status: mid.status, state: mid.posting.state, savedXeroId: mid.posting.xero_document_id },
      afterRetry: { status: out.status, state: out.posting.state, adopted: out.posting.adopted, failure: out.posting.failure_code, reason: out.posting.failure_reason },
      billsInXeroWithThisNumber: same.length,
      events: out.events,
    };
    expect(same).toHaveLength(1);
    expect(out.status).toBe("posted");
  });

  scenario("D")("D. a rejected post: an archived account", async () => {
    const inv = await approved({ suffix: "D", supplier: suppliers.brightwell, name: "Brightwell Packaging Ltd", lines: [{ description: "Archived-account test (synthetic)", net: 10, vat: 2, nominal: "7650" }] });
    const before = client.creates;
    await runPost(service, inv.id, TENANT, deps());
    const out = await outcome(inv.id);
    const created = client.creates - before;
    report.D_rejected = {
      invoice: inv.number,
      viaJob: { status: out.status, failure: out.posting.failure_code, reason: out.error, documentsCreated: created, events: out.events },
      // Run 2612021220 also sent this bill straight to Xero, skipping our check: Xero ACCEPTED it as a draft
      // (CP-LIVE-2612021220-D-RAW). Xero does not refuse archived accounts on draft bills, so our check is
      // what gives the reason. Not repeated.
      directToXero_run2612021220: "accepted as a draft",
    };
    expect(out.status).toBe("failed");
    expect(out.posting.failure_code).toBe("account_archived");
    expect(created).toBe(0);
  });

  it("settings in force", () => {
    report.referenceSearchConfirmedFlag = REFERENCE_SEARCH_CONFIRMED;
  });
});
