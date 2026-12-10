// An in-memory Xero Accounting API for posting tests. It behaves like the parts of Xero posting relies on:
// PUT creates (never updates), the Idempotency-Key replays the first response for the same key, `where`
// filters on Type, Reference, Contact and Date, GET by id, attachments overwrite by file name, and a 400
// carries Xero's validation message. Faults can be injected per call.
import { randomUUID } from "node:crypto";
import { XeroRequestError, XeroValidationError, TransientXeroError } from "@/lib/xero/errors";
import type { XeroClient } from "@/lib/xero/posting";

export type FakeDoc = Record<string, unknown> & { Status: string; Total: number; Attachments: string[] };

type Query = Record<string, string | number | boolean | undefined> | undefined;

export type Fault =
  /** Xero creates the document, but the response never arrives. */
  | { on: "create"; kind: "lost_response" }
  /** No response and nothing created. */
  | { on: "create" | "attach" | "get"; kind: "network" }
  | { on: "create" | "attach"; kind: "validation"; message: string }
  | { on: "create"; kind: "no_id" };

export class FakeXero implements XeroClient {
  org = { IsDemoCompany: true, BaseCurrency: "GBP", PeriodLockDate: null as string | null, EndOfYearLockDate: null as string | null };
  currencies = ["GBP", "EUR"];
  contacts = new Map<string, { Name: string; ContactStatus: string }>();
  accounts: { Code: string; Status: string }[] = [
    { Code: "5010", Status: "ACTIVE" },
    { Code: "7400", Status: "ACTIVE" },
  ];
  taxRates: { TaxType: string; Status: string }[] = [
    { TaxType: "INPUT2", Status: "ACTIVE" },
    { TaxType: "NONE", Status: "ACTIVE" },
  ];
  invoices: FakeDoc[] = [];
  creditNotes: FakeDoc[] = [];
  faults: Fault[] = [];
  /** Added to every created document's total (Xero recalculating differently). */
  totalDrift = 0;
  /** Milliseconds each call takes, so concurrent posting can interleave. */
  latencyMs = 0;
  calls: { method: string; path: string; where?: string; idempotencyKey?: string }[] = [];
  private replay = new Map<string, unknown>();

  addContact(name = "Brightwell Packaging Ltd", status = "ACTIVE"): string {
    const id = randomUUID();
    this.contacts.set(id, { Name: name, ContactStatus: status });
    return id;
  }

  private fault(on: Fault["on"]): Fault | undefined {
    const i = this.faults.findIndex((f) => f.on === on);
    return i >= 0 ? this.faults.splice(i, 1)[0] : undefined;
  }

  private async tick() {
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
  }

  private store(endpoint: string): FakeDoc[] {
    return endpoint === "CreditNotes" ? this.creditNotes : this.invoices;
  }

  async get<T>(path: string, options?: { query?: Query }): Promise<T | null> {
    this.calls.push({ method: "GET", path, where: options?.query?.where === undefined ? undefined : String(options.query.where) });
    await this.tick();
    const f = this.fault("get");
    if (f?.kind === "network") throw new TransientXeroError("Could not reach Xero.");
    const [endpoint, id] = path.split("/");
    switch (endpoint) {
      case "Organisation":
        return { Organisations: [this.org] } as T;
      case "Currencies":
        return { Currencies: this.currencies.map((Code) => ({ Code })) } as T;
      case "Accounts":
        return { Accounts: this.accounts } as T;
      case "TaxRates":
        return { TaxRates: this.taxRates } as T;
      case "Contacts": {
        const c = this.contacts.get(id);
        if (!c) throw new XeroRequestError(404, "Contacts");
        return { Contacts: [{ ContactID: id, ...c }] } as T;
      }
      case "Invoices":
      case "CreditNotes": {
        const idField = endpoint === "Invoices" ? "InvoiceID" : "CreditNoteID";
        const all = this.store(endpoint);
        if (id) {
          const doc = all.find((d) => d[idField] === id);
          if (!doc) throw new XeroRequestError(404, endpoint);
          return { [endpoint]: [structuredClone(doc)] } as T;
        }
        return { [endpoint]: all.filter((d) => matchesWhere(d, String(options?.query?.where ?? ""))).map((d) => structuredClone(d)) } as T;
      }
      default:
        throw new XeroRequestError(404, endpoint);
    }
  }

  async putJson<T>(path: string, json: unknown, options?: { query?: Query; idempotencyKey?: string }): Promise<T> {
    this.calls.push({ method: "PUT", path, idempotencyKey: options?.idempotencyKey });
    const key = options?.idempotencyKey ? `${path}|${options.idempotencyKey}` : null;
    if (key && this.replay.has(key)) return structuredClone(this.replay.get(key)) as T;
    await this.tick();
    if (key && this.replay.has(key)) return structuredClone(this.replay.get(key)) as T; // a concurrent twin got there first
    const f = this.fault("create");
    if (f?.kind === "network") throw new TransientXeroError("Could not reach Xero.");
    if (f?.kind === "validation") throw new XeroValidationError(f.message, path);

    const endpoint = path as "Invoices" | "CreditNotes";
    const idField = endpoint === "Invoices" ? "InvoiceID" : "CreditNoteID";
    const body = (json as Record<string, Record<string, unknown>[]>)[endpoint][0];
    const lines = body.LineItems as { Quantity: number; UnitAmount: number; TaxAmount: number }[];
    const sub = lines.reduce((s, l) => s + Math.round(l.Quantity * l.UnitAmount * 100) / 100, 0);
    const tax = lines.reduce((s, l) => s + l.TaxAmount, 0);
    const doc: FakeDoc = {
      ...structuredClone(body),
      [idField]: randomUUID(),
      Status: "DRAFT",
      Total: Math.round((sub + tax + this.totalDrift) * 100) / 100,
      Attachments: [],
    };
    this.store(endpoint).push(doc);
    const response = { [endpoint]: [f?.kind === "no_id" ? { Status: "DRAFT" } : structuredClone(doc)] };
    if (key) this.replay.set(key, response);
    if (f?.kind === "lost_response") throw new TransientXeroError("Could not reach Xero.");
    return structuredClone(response) as T;
  }

  async putBytes<T>(path: string, _bytes: Uint8Array, _contentType: string, options?: { idempotencyKey?: string }): Promise<T> {
    this.calls.push({ method: "PUT", path, idempotencyKey: options?.idempotencyKey });
    await this.tick();
    const f = this.fault("attach");
    if (f?.kind === "network") throw new TransientXeroError("Could not reach Xero.");
    if (f?.kind === "validation") throw new XeroValidationError(f.message, path);
    const [endpoint, id, , name] = path.split("/");
    const idField = endpoint === "Invoices" ? "InvoiceID" : "CreditNoteID";
    const doc = this.store(endpoint).find((d) => d[idField] === id);
    if (!doc) throw new XeroRequestError(404, endpoint);
    const file = decodeURIComponent(name);
    if (!doc.Attachments.includes(file)) doc.Attachments.push(file); // PUT to the same name overwrites
    return { Attachments: [{ FileName: file }] } as T;
  }

  creates(): number {
    return this.invoices.length + this.creditNotes.length;
  }
}

/** The two `where` shapes posting uses. */
function matchesWhere(doc: Record<string, unknown>, where: string): boolean {
  const type = /Type=="([A-Z]+)"/.exec(where)?.[1];
  if (type && doc.Type !== type) return false;
  const ref = /Reference=="([^"]*)"/.exec(where)?.[1];
  if (ref !== undefined && doc.Reference !== ref) return false;
  const contact = /Contact\.ContactID==guid\("([^"]+)"\)/.exec(where)?.[1];
  if (contact && (doc.Contact as { ContactID?: string })?.ContactID !== contact) return false;
  const date = /Date==DateTime\((\d+), (\d+), (\d+)\)/.exec(where);
  if (date) {
    const want = `${date[1]}-${date[2].padStart(2, "0")}-${date[3].padStart(2, "0")}`;
    if (doc.Date !== want) return false;
  }
  return true;
}
