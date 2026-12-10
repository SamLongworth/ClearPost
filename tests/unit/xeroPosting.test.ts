// Posting to Xero against an in-memory Xero (tests/fakes/fakeXero.ts): every path in docs/week3-plan.md,
// section 2, and the founder's additions of 2026-12-01. Nothing here reaches the network.
import { describe, expect, it } from "vitest";
import { XeroApi } from "@/lib/xero/api";
import { attachmentName, buildXeroDocument, classifyXeroMessage, FAILURE_REASON, referenceFor, urlFor } from "@/lib/xero/bill";
import type { FailureCode, PostableInvoice } from "@/lib/xero/bill";
import { TransientXeroError, XeroValidationError } from "@/lib/xero/errors";
import { postToXero, REFERENCE_SEARCH_CONFIRMED, xeroDate } from "@/lib/xero/posting";
import type { PostingDeps, PostingProgress } from "@/lib/xero/posting";
import { FakeXero } from "../fakes/fakeXero";

const ID = "3f6c1a52-8d4e-4b7a-9c21-5e0f7d8a9b10";
const BASE = "https://app.clearpost.example";
const PDF = new TextEncoder().encode("%PDF-1.7 synthetic");

function invoice(xero: FakeXero, over: Partial<PostableInvoice> = {}): PostableInvoice {
  return {
    id: ID,
    docType: "invoice",
    invoiceNumber: "BW-10442",
    invoiceDate: "2026-11-20",
    dueDate: "2026-12-20",
    currency: "GBP",
    net: 100,
    vat: 20,
    gross: 120,
    contactId: xero.contacts.keys().next().value ?? xero.addContact(),
    nominal: "5010",
    taxType: "INPUT2",
    tracking: null,
    lines: [{ description: "Corrugated boxes", quantity: 4, unitAmount: 25, net: 100, vat: 20, nominal: "5010", taxType: "INPUT2", tracking: null }],
    ...over,
  };
}

/** Deps that record checkpoints the way the job saves them. */
function harness(xero: FakeXero, over: Partial<PostingDeps> = {}) {
  const saved: { documentId: string | null; how: string | null; attached: boolean } = { documentId: null, how: null, attached: false };
  const deps: PostingDeps = {
    api: xero,
    allowLive: false,
    baseUrl: BASE,
    loadFile: async () => ({ bytes: PDF, mime: "application/pdf" }),
    saveDocument: async (id, how) => {
      saved.documentId = id;
      saved.how = how;
    },
    saveAttached: async () => {
      saved.attached = true;
    },
    ...over,
  };
  const progress = (attempt: number): PostingProgress => ({ attempt, documentId: saved.documentId, attached: saved.attached });
  return { deps, saved, progress };
}

function setup() {
  const xero = new FakeXero();
  xero.addContact();
  return xero;
}

const puts = (xero: FakeXero) => xero.calls.filter((c) => c.method === "PUT" && !c.path.includes("/Attachments/"));

// ================================================================== the field mapping

describe("buildXeroDocument", () => {
  it("makes a draft bill with the contact by id only, our Reference, a Url with only the invoice id, and the printed VAT per line", () => {
    const xero = setup();
    const inv = invoice(xero, { tracking: { category: "Cost centre", option: "Leeds" } });
    const doc = (buildXeroDocument(inv, BASE).Invoices as Record<string, unknown>[])[0];
    expect(doc).toMatchObject({
      Type: "ACCPAY",
      Status: "DRAFT",
      Contact: { ContactID: inv.contactId },
      Date: "2026-11-20",
      DueDate: "2026-12-20",
      CurrencyCode: "GBP",
      LineAmountTypes: "Exclusive",
      InvoiceNumber: "BW-10442",
      Reference: `Clearpost ${ID}`,
      Url: `${BASE}/review-queue/${ID}`,
    });
    expect(Object.keys(doc.Contact as object)).toEqual(["ContactID"]);
    expect(doc.Url).not.toMatch(/BW-10442|Brightwell|120/); // nothing from the invoice but its id
    expect(doc.LineItems).toEqual([
      { Description: "Corrugated boxes", Quantity: 4, UnitAmount: 25, AccountCode: "5010", TaxType: "INPUT2", TaxAmount: 20, Tracking: [{ Name: "Cost centre", Option: "Leeds" }] },
    ]);
  });

  it("uses one unit at the line amount when the printed quantity and price do not make up the line", () => {
    const xero = setup();
    const inv = invoice(xero, { lines: [{ description: "Fuel surcharge", quantity: 3, unitAmount: 9.99, net: 30, vat: 6, nominal: null, taxType: null, tracking: null }] });
    const line = ((buildXeroDocument(inv, BASE).Invoices as Record<string, unknown>[])[0].LineItems as Record<string, unknown>[])[0];
    expect(line).toMatchObject({ Quantity: 1, UnitAmount: 30, AccountCode: "5010", TaxType: "INPUT2", TaxAmount: 6 });
  });

  it("posts a supplier credit note with positive amounts, its own number field, and no Reference, Url or due date", () => {
    const xero = setup();
    const inv = invoice(xero, { docType: "credit_note", net: -50, vat: -10, gross: -60, lines: [{ description: "Returned pallets", quantity: 1, unitAmount: -50, net: -50, vat: -10, nominal: "5010", taxType: "INPUT2", tracking: null }] });
    const doc = (buildXeroDocument(inv, BASE).CreditNotes as Record<string, unknown>[])[0];
    expect(doc).toMatchObject({ Type: "ACCPAYCREDIT", CreditNoteNumber: "BW-10442" });
    expect(doc).not.toHaveProperty("Reference");
    expect(doc).not.toHaveProperty("Url");
    expect(doc).not.toHaveProperty("DueDate");
    expect((doc.LineItems as Record<string, unknown>[])[0]).toMatchObject({ UnitAmount: 50, TaxAmount: 10 });
  });

  it("leaves the Url out unless it is a public https address without a port (Xero refuses ports)", () => {
    expect(urlFor(ID, null)).toBeNull();
    expect(urlFor(ID, "clearpost.example")).toBeNull();
    expect(urlFor(ID, "http://localhost:3000")).toBeNull();
    expect(urlFor(ID, "https://localhost")).toBeNull();
    expect(urlFor(ID, "https://app.clearpost.example:8443")).toBeNull();
    expect(urlFor(ID, "http://app.clearpost.example")).toBeNull();
    expect(urlFor(ID, "https://127.0.0.1")).toBeNull();
    expect(urlFor(ID, `${BASE}/`)).toBe(`${BASE}/review-queue/${ID}`);
    const xero = setup();
    expect((buildXeroDocument(invoice(xero), null).Invoices as Record<string, unknown>[])[0]).not.toHaveProperty("Url");
  });

  it("names the attachment without characters Xero refuses", () => {
    const xero = setup();
    expect(attachmentName(invoice(xero, { invoiceNumber: 'INV/2026:<7>?*"[a](b){c}+|\\' }), "application/pdf")).toBe("INV-2026--7-----a--b--c----.pdf");
    expect(attachmentName(invoice(xero, { invoiceNumber: null }), "image/png")).toBe(`${ID}.png`);
  });

  it("reads Xero's two date formats", () => {
    expect(xeroDate("/Date(1764460800000+0000)/")).toBe("2025-11-30");
    expect(xeroDate("2026-03-31T00:00:00")).toBe("2026-03-31");
    expect(xeroDate(null)).toBeNull();
  });
});

describe("failure reasons", () => {
  const codes = Object.keys(FAILURE_REASON) as FailureCode[];

  it("every code has a plain reason with no gaps", () => {
    for (const c of codes) {
      const text = FAILURE_REASON[c]();
      expect(text.length, c).toBeGreaterThan(30);
      expect(text, c).not.toMatch(/undefined|null|\s{2}| \./);
    }
  });

  it("problems in the invoice are fixed by sending it back; problems in Xero by fixing Xero and retrying", () => {
    for (const c of ["account_missing", "incomplete"] as const) expect(FAILURE_REASON[c]()).toMatch(/send the invoice back to review/);
    for (const c of ["locked_period", "tax_type_missing", "account_archived"] as const) {
      expect(FAILURE_REASON[c]()).toMatch(/send the invoice back to review/);
      expect(FAILURE_REASON[c]()).toMatch(/retry/);
    }
    for (const c of ["currency_not_enabled", "contact_archived", "contact_missing", "attachment_failed", "retries_exhausted"] as const) expect(FAILURE_REASON[c]()).toMatch(/[Rr]etry/);
  });

  it("maps Xero's validation wording to a reason", () => {
    expect(classifyXeroMessage("The document date cannot be before the period lock date of 31 Mar 2026")).toBe("locked_period");
    expect(classifyXeroMessage("The Currency code USD is not subscribed to by the organisation")).toBe("currency_not_enabled");
    expect(classifyXeroMessage("The TaxType code INPUT9 does not exist or cannot be used for this type of transaction.")).toBe("tax_type_missing");
    expect(classifyXeroMessage("The contact has been archived.")).toBe("contact_archived");
    expect(classifyXeroMessage("Account code '5010' has been archived, or deleted.")).toBe("account_archived");
    expect(classifyXeroMessage("Account code '9999' is not a valid code for this document.")).toBe("account_missing");
    expect(classifyXeroMessage("Something else entirely")).toBe("rejected");
  });
});

// ================================================================== posting

describe("postToXero: the normal path", () => {
  it("creates one draft bill, saves its id, attaches the document, and reports it posted", async () => {
    const xero = setup();
    const { deps, saved, progress } = harness(xero);
    const res = await postToXero(invoice(xero), progress(1), deps);
    expect(res).toMatchObject({ kind: "posted", adopted: false });
    expect(xero.creates()).toBe(1);
    expect(saved).toMatchObject({ documentId: xero.invoices[0].InvoiceID, how: "created", attached: true });
    expect(xero.invoices[0]).toMatchObject({ Status: "DRAFT", Total: 120, Attachments: ["BW-10442.pdf"] });
    expect(puts(xero)[0].idempotencyKey).toBe(`clearpost:${ID}:1`);
    expect(xero.calls.find((c) => c.path.includes("/Attachments/"))?.idempotencyKey).toBe(`clearpost:${ID}:1:attachment`);
  });

  it("keeps the supplier's printed VAT (per-line TaxAmount) so the total matches even where Xero's own rounding would not", async () => {
    const xero = setup();
    const { deps, progress } = harness(xero);
    // 20% of 33.33 is 6.666: Xero would calculate 6.67 per line, 13.33 printed for the two lines together.
    const lines = [
      { description: "Item A", quantity: 1, unitAmount: 33.33, net: 33.33, vat: 6.66, nominal: "5010", taxType: "INPUT2", tracking: null },
      { description: "Item B", quantity: 1, unitAmount: 33.33, net: 33.33, vat: 6.67, nominal: "5010", taxType: "INPUT2", tracking: null },
    ];
    const res = await postToXero(invoice(xero, { net: 66.66, vat: 13.33, gross: 79.99, lines }), progress(1), deps);
    expect(res.kind).toBe("posted");
    expect(xero.invoices[0].Total).toBe(79.99);
  });

  it("posts a supplier credit note", async () => {
    const xero = setup();
    const { deps, progress } = harness(xero);
    const res = await postToXero(invoice(xero, { docType: "credit_note", net: -50, vat: -10, gross: -60, lines: [] }), progress(1), deps);
    expect(res.kind).toBe("posted");
    expect(xero.creditNotes).toHaveLength(1);
    expect(xero.creditNotes[0]).toMatchObject({ Type: "ACCPAYCREDIT", Total: 60, Attachments: ["BW-10442.pdf"] });
  });
});

describe("postToXero: checks before sending (nothing is created)", () => {
  async function expectFailure(xero: FakeXero, inv: PostableInvoice, code: FailureCode, over: Partial<PostingDeps> = {}) {
    const { deps, progress } = harness(xero, over);
    const res = await postToXero(inv, progress(1), deps);
    expect(res).toMatchObject({ kind: "failed", code, documentId: null });
    expect(xero.creates()).toBe(0);
    return res;
  }

  it("refuses an organisation that is not a demo company", async () => {
    const xero = setup();
    xero.org.IsDemoCompany = false;
    await expectFailure(xero, invoice(xero), "not_demo");
    expect(xero.calls).toHaveLength(1); // only the Organisation was read
  });

  it("posts to a non-demo organisation only when live posting is allowed", async () => {
    const xero = setup();
    xero.org.IsDemoCompany = false;
    const { deps, progress } = harness(xero, { allowLive: true });
    expect((await postToXero(invoice(xero), progress(1), deps)).kind).toBe("posted");
  });

  it("a date in a locked period", async () => {
    const xero = setup();
    xero.org.PeriodLockDate = "/Date(1764460800000+0000)/"; // 2025-11-30
    xero.org.EndOfYearLockDate = "2026-11-30T00:00:00";
    const res = await expectFailure(xero, invoice(xero), "locked_period");
    expect(res.kind === "failed" && res.reason).toMatch(/2026-11-20.*2026-11-30/);
  });

  it("a currency not enabled in Xero", async () => {
    const xero = setup();
    const res = await expectFailure(xero, invoice(xero, { currency: "USD" }), "currency_not_enabled");
    expect(res.kind === "failed" && res.reason).toMatch(/USD/);
  });

  it("a tax type missing from the organisation", async () => {
    const xero = setup();
    xero.taxRates = [{ TaxType: "INPUT2", Status: "DELETED" }];
    const res = await expectFailure(xero, invoice(xero), "tax_type_missing");
    expect(res.kind === "failed" && res.reason).toMatch(/INPUT2/);
  });

  it("an archived contact", async () => {
    const xero = new FakeXero();
    xero.addContact("Calder Valley Energy", "ARCHIVED");
    const res = await expectFailure(xero, invoice(xero), "contact_archived");
    expect(res.kind === "failed" && res.reason).toMatch(/Calder Valley Energy/);
  });

  it("a missing contact", async () => {
    const xero = setup();
    await expectFailure(xero, invoice(xero, { contactId: "0b8e3f1c-2222-4a4a-8b8b-123456789abc" }), "contact_missing");
  });

  it("an archived account", async () => {
    const xero = setup();
    xero.accounts.push({ Code: "7650", Status: "ARCHIVED" });
    const inv = invoice(xero);
    inv.lines[0].nominal = "7650";
    const res = await expectFailure(xero, inv, "account_archived");
    expect(res.kind === "failed" && res.reason).toMatch(/7650/);
  });

  it("a missing account", async () => {
    const xero = setup();
    await expectFailure(xero, invoice(xero, { nominal: "9999", lines: [] }), "account_missing");
  });

  it("Xero refusing the bill: the reason is classified and Xero's text kept (capped) for admins and approvers", async () => {
    const xero = setup();
    xero.faults.push({ on: "create", kind: "validation", message: "The document date cannot be before the period lock date." });
    const res = await expectFailure(xero, invoice(xero), "locked_period");
    expect(res.kind === "failed" && res.xeroMessage).toBe("The document date cannot be before the period lock date.");
  });
});

describe("postToXero: never a second bill", () => {
  it("Xero created the bill but the answer was lost: the retry finds it (ours, by Reference) and adopts it", async () => {
    const xero = setup();
    const { deps, saved, progress } = harness(xero);
    xero.faults.push({ on: "create", kind: "lost_response" });
    await expect(postToXero(invoice(xero), progress(1), deps)).rejects.toBeInstanceOf(TransientXeroError);
    expect(saved.documentId).toBeNull();
    const res = await postToXero(invoice(xero), progress(2), deps);
    expect(res).toMatchObject({ kind: "posted", adopted: true });
    expect(xero.creates()).toBe(1);
    expect(saved.how).toBe("adopted");
    expect(puts(xero)).toHaveLength(1); // the retry did not even try to create
  });

  it("a saved Xero id is used first, so a retry never searches or creates", async () => {
    const xero = setup();
    const { deps, saved, progress } = harness(xero);
    xero.faults.push({ on: "attach", kind: "network" });
    await expect(postToXero(invoice(xero), progress(1), deps)).rejects.toBeInstanceOf(TransientXeroError);
    expect(saved.documentId).toBe(xero.invoices[0].InvoiceID);
    xero.calls = [];
    const res = await postToXero(invoice(xero), progress(2), deps);
    expect(res).toMatchObject({ kind: "posted", adopted: false });
    expect(xero.calls.some((c) => c.path === "Invoices" && c.method === "GET")).toBe(false); // no search
    expect(xero.creates()).toBe(1);
  });

  it("a saved id whose bill was deleted in Xero: looks again, and creates a fresh one", async () => {
    const xero = setup();
    const { deps, saved, progress } = harness(xero);
    await postToXero(invoice(xero), progress(1), deps);
    xero.invoices[0].Status = "DELETED";
    saved.attached = false;
    const res = await postToXero(invoice(xero), progress(2), deps);
    expect(res).toMatchObject({ kind: "posted" });
    expect(xero.creates()).toBe(2);
    expect(xero.invoices.filter((d) => d.Status !== "DELETED")).toHaveLength(1);
  });

  it("a matching bill that Clearpost did not clearly make: stop for a person, create nothing", async () => {
    const xero = setup();
    const inv = invoice(xero);
    xero.invoices.push({ InvoiceID: crypto.randomUUID(), Type: "ACCPAY", Contact: { ContactID: inv.contactId }, Date: inv.invoiceDate, InvoiceNumber: "bw 10442", Status: "AUTHORISED", Total: 120, Attachments: [] });
    const { deps, progress } = harness(xero);
    expect(await postToXero(inv, progress(1), deps)).toMatchObject({ kind: "failed", code: "duplicate_ambiguous" });
    expect(xero.creates()).toBe(1);
  });

  it("two matching bills, one ours by Reference: the Reference search finds exactly ours and it is reused; nothing is created", async () => {
    const xero = setup();
    const inv = invoice(xero);
    const base = { Type: "ACCPAY", Contact: { ContactID: inv.contactId }, Date: inv.invoiceDate, InvoiceNumber: "BW-10442", Status: "DRAFT", Total: 120, Attachments: [] };
    const ours = crypto.randomUUID();
    xero.invoices.push({ ...base, InvoiceID: ours, Reference: referenceFor(ID) }, { ...base, InvoiceID: crypto.randomUUID() });
    const { deps, progress } = harness(xero);
    expect(await postToXero(inv, progress(1), deps)).toMatchObject({ kind: "posted", documentId: ours, adopted: true });
    expect(xero.creates()).toBe(2);
  });

  it("two matching bills without Reference search: stop for a person, create nothing", async () => {
    const xero = setup();
    const inv = invoice(xero);
    const base = { Type: "ACCPAY", Contact: { ContactID: inv.contactId }, Date: inv.invoiceDate, InvoiceNumber: "BW-10442", Status: "DRAFT", Total: 120, Attachments: [] };
    xero.invoices.push({ ...base, InvoiceID: crypto.randomUUID(), Reference: referenceFor(ID) }, { ...base, InvoiceID: crypto.randomUUID() });
    const { deps, progress } = harness(xero, { referenceSearch: false });
    expect(await postToXero(inv, progress(1), deps)).toMatchObject({ kind: "failed", code: "duplicate_ambiguous" });
    expect(xero.creates()).toBe(2);
  });

  it("a bill for the same supplier and date with another number or total is not a match", async () => {
    const xero = setup();
    const inv = invoice(xero);
    const base = { Type: "ACCPAY", Contact: { ContactID: inv.contactId }, Date: inv.invoiceDate, Status: "DRAFT", Attachments: [] };
    xero.invoices.push({ ...base, InvoiceID: crypto.randomUUID(), InvoiceNumber: "BW-10443", Total: 120 }, { ...base, InvoiceID: crypto.randomUUID(), InvoiceNumber: "BW-10442", Total: 121 });
    const { deps, progress } = harness(xero);
    expect((await postToXero(inv, progress(1), deps)).kind).toBe("posted");
    expect(xero.creates()).toBe(3);
  });

  it("searches by Reference first (confirmed live on 2026-12-02), then by contact and date", async () => {
    expect(REFERENCE_SEARCH_CONFIRMED).toBe(true);
    const xero = setup();
    const { deps, progress } = harness(xero);
    await postToXero(invoice(xero), progress(1), deps);
    const searches = xero.calls.filter((c) => c.method === "GET" && c.path === "Invoices").map((c) => c.where ?? "");
    expect(searches).toHaveLength(2);
    expect(searches[0]).toBe(`Type=="ACCPAY" AND Reference=="Clearpost ${ID}"`);
    expect(searches[1]).toMatch(/^Type=="ACCPAY" AND Contact\.ContactID==guid\("[0-9a-f-]{36}"\) AND Date==DateTime\(2026, 11, 20\)$/);
  });

  it("with Reference search switched off, only contact and date are searched", async () => {
    const xero = setup();
    const { deps, progress } = harness(xero, { referenceSearch: false });
    await postToXero(invoice(xero), progress(1), deps);
    const searches = xero.calls.filter((c) => c.method === "GET" && c.path === "Invoices").map((c) => c.where ?? "");
    expect(searches).toHaveLength(1);
    expect(searches.some((w) => w.includes("Reference"))).toBe(false);
  });

  it("credit notes have no Reference, so they are never searched by it", async () => {
    const xero = setup();
    const { deps, progress } = harness(xero);
    await postToXero(invoice(xero, { docType: "credit_note", net: -50, vat: -10, gross: -60, lines: [] }), progress(1), deps);
    expect(xero.calls.some((c) => (c.where ?? "").includes("Reference"))).toBe(false);
  });

  it("with Reference search on, a bill found by our Reference is adopted; two are ambiguous", async () => {
    const xero = setup();
    const { deps, progress } = harness(xero, { referenceSearch: true });
    xero.faults.push({ on: "create", kind: "lost_response" });
    await expect(postToXero(invoice(xero), progress(1), deps)).rejects.toBeInstanceOf(TransientXeroError);
    expect(await postToXero(invoice(xero), progress(2), deps)).toMatchObject({ kind: "posted", adopted: true });

    const xero2 = setup();
    const h2 = harness(xero2, { referenceSearch: true });
    const twin = { Type: "ACCPAY", Reference: referenceFor(ID), Status: "DRAFT", Total: 999, Attachments: [] };
    xero2.invoices.push({ ...twin, InvoiceID: crypto.randomUUID() }, { ...twin, InvoiceID: crypto.randomUUID() });
    expect(await postToXero(invoice(xero2), h2.progress(1), h2.deps)).toMatchObject({ kind: "failed", code: "duplicate_ambiguous" });
  });

  it("Xero answers without an id: looks again and adopts what it made, rather than risk a second", async () => {
    const xero = setup();
    xero.faults.push({ on: "create", kind: "no_id" });
    const { deps, progress } = harness(xero);
    expect(await postToXero(invoice(xero), progress(1), deps)).toMatchObject({ kind: "posted" });
    expect(xero.creates()).toBe(1);
  });

  it("the same attempt sent twice carries the same Idempotency-Key, and Xero replays the first answer", async () => {
    const xero = setup();
    xero.latencyMs = 5;
    const a = harness(xero);
    const b = harness(xero);
    const [ra, rb] = await Promise.all([postToXero(invoice(xero), a.progress(1), a.deps), postToXero(invoice(xero), b.progress(1), b.deps)]);
    expect(ra.kind).toBe("posted");
    expect(rb.kind).toBe("posted");
    expect(xero.creates()).toBe(1);
  });
});

describe("postToXero: keep the draft and fail", () => {
  it("total mismatch: the draft is kept, nothing attached, and after correcting it in Xero a retry uses the same draft", async () => {
    const xero = setup();
    xero.totalDrift = 0.01;
    const { deps, saved, progress } = harness(xero);
    const res = await postToXero(invoice(xero), progress(1), deps);
    expect(res).toMatchObject({ kind: "failed", code: "total_mismatch", documentId: xero.invoices[0].InvoiceID });
    expect(res.kind === "failed" && res.reason).toMatch(/120\.01.*120\.00/);
    expect(saved.documentId).toBe(xero.invoices[0].InvoiceID);
    expect(xero.invoices[0].Attachments).toEqual([]);

    xero.invoices[0].Total = 120; // corrected in Xero
    expect(await postToXero(invoice(xero), progress(2), deps)).toMatchObject({ kind: "posted", adopted: false });
    expect(xero.creates()).toBe(1);
    expect(xero.invoices[0].Attachments).toEqual(["BW-10442.pdf"]);
  });

  it("attachment refused: the draft is kept, and a retry only attaches", async () => {
    const xero = setup();
    xero.faults.push({ on: "attach", kind: "validation", message: "The file is too large." });
    const { deps, progress } = harness(xero);
    const res = await postToXero(invoice(xero), progress(1), deps);
    expect(res).toMatchObject({ kind: "failed", code: "attachment_failed", xeroMessage: "The file is too large.", documentId: xero.invoices[0].InvoiceID });
    xero.calls = [];
    expect((await postToXero(invoice(xero), progress(2), deps)).kind).toBe("posted");
    expect(puts(xero)).toHaveLength(0);
    expect(xero.creates()).toBe(1);
    expect(xero.invoices[0].Attachments).toHaveLength(1);
  });

  it("already attached: a retry does not attach again", async () => {
    const xero = setup();
    const { deps, saved, progress } = harness(xero);
    await postToXero(invoice(xero), progress(1), deps);
    expect(saved.attached).toBe(true);
    xero.calls = [];
    await postToXero(invoice(xero), progress(2), deps);
    expect(xero.calls.some((c) => c.path.includes("/Attachments/"))).toBe(false);
  });
});

// ================================================================== the HTTP client

describe("XeroApi writes", () => {
  type Call = { url: string; init: RequestInit };
  function api(responses: Response[]) {
    const calls: Call[] = [];
    const client = new XeroApi({
      xeroTenantId: "org-1",
      getAccessToken: async () => "token",
      fetch: async (url: string, init?: RequestInit) => {
        calls.push({ url, init: init ?? {} });
        const r = responses.shift();
        if (!r) throw new Error("network down");
        return r;
      },
    });
    return { client, calls };
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("PUT sends JSON, the Idempotency-Key and the query", async () => {
    const { client, calls } = api([json(200, { Invoices: [{ InvoiceID: "x" }] })]);
    await client.putJson("Invoices", { Invoices: [] }, { query: { unitdp: 4 }, idempotencyKey: "clearpost:abc:1" });
    const h = calls[0].init.headers as Record<string, string>;
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].url).toBe("https://api.xero.com/api.xro/2.0/Invoices?unitdp=4");
    expect(h["Idempotency-Key"]).toBe("clearpost:abc:1");
    expect(h["Content-Type"]).toBe("application/json");
    expect(h["xero-tenant-id"]).toBe("org-1");
  });

  it("caps the Idempotency-Key at Xero's 128 characters", async () => {
    const { client, calls } = api([json(200, {})]);
    await client.putJson("Invoices", {}, { idempotencyKey: "k".repeat(200) });
    expect((calls[0].init.headers as Record<string, string>)["Idempotency-Key"]).toHaveLength(128);
  });

  it("PUT bytes sends the file's own type and length", async () => {
    const { client, calls } = api([json(200, { Attachments: [] })]);
    await client.putBytes("Invoices/x/Attachments/a.pdf", PDF, "application/pdf");
    const h = calls[0].init.headers as Record<string, string>;
    expect(h["Content-Type"]).toBe("application/pdf");
    expect(h["Content-Length"]).toBe(String(PDF.length));
  });

  it("a 400 keeps only Xero's validation messages, capped at 300 characters, and not in the error's own message", async () => {
    const long = "A".repeat(400);
    const body = { ErrorNumber: 10, Type: "ValidationException", Message: "A validation exception occurred", Elements: [{ InvoiceID: "secret-body-part", ValidationErrors: [{ Message: "Account code '5010' has been archived, or deleted." }, { Message: long }] }] };
    const { client } = api([json(400, body)]);
    const err = await client.putJson("Invoices", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(XeroValidationError);
    const v = err as XeroValidationError;
    expect(v.xeroMessage.startsWith("Account code '5010' has been archived, or deleted. AAA")).toBe(true);
    expect(v.xeroMessage).toHaveLength(300);
    expect(v.xeroMessage).not.toMatch(/secret-body-part/);
    expect(v.message).toBe("Xero rejected Invoices as invalid.");
  });

  it("no response at all is a transient error (posting looks for the document before creating again)", async () => {
    const { client } = api([]);
    await expect(client.putJson("Invoices", {})).rejects.toBeInstanceOf(TransientXeroError);
  });
});
