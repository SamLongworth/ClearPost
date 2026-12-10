// Posting one approved invoice to Xero as a draft bill (or supplier credit note) with its PDF attached.
// Pure orchestration over an injected Xero client and storage callbacks, so every path is tested against a
// fake Xero. Never logs or keeps response bodies; Xero's validation text (capped at 300 characters) is kept
// only to show admins and approvers.
//
// Never a second bill (docs/week3-plan.md, section 2, and the founder's additions of 2026-12-01):
//   1. the Xero id saved by an earlier attempt is checked first;
//   2. then our Reference marker (bills only): the live Demo Company run on 2026-12-02 showed Reference
//      persists on a draft bill and is found by a Reference filter straight after creation
//      (REFERENCE_SEARCH_CONFIRMED);
//   3. then contact, number, date and total. Exactly one match that is clearly ours is adopted; one that is
//      not clearly ours, or more than one, stops the posting for a person. Nothing is created when it is
//      ambiguous.
//   Only when all three find nothing is a document created, with Xero's Idempotency-Key for quick retries,
//   and its id is saved at once.
import { attachmentName, buildXeroDocument, classifyXeroMessage, expectedTotal, FAILURE_REASON, referenceFor, xeroKind } from "./bill";
import type { FailureCode, PostableInvoice } from "./bill";
import { XeroRequestError, XeroValidationError } from "./errors";

/**
 * Confirmed by the live Demo Company run of 2026-12-02 (evals/reports/xero-live-2612021222.json): a draft
 * bill kept "Clearpost <id>" in Reference, and Type=="ACCPAY" AND Reference=="..." found exactly that bill
 * straight after creation.
 */
export const REFERENCE_SEARCH_CONFIRMED = true;

export type XeroClient = {
  get<T>(path: string, options?: { query?: Record<string, string | number | boolean | undefined> }): Promise<T | null>;
  putJson<T>(path: string, json: unknown, options?: { query?: Record<string, string | number | boolean | undefined>; idempotencyKey?: string }): Promise<T>;
  putBytes<T>(path: string, bytes: Uint8Array, contentType: string, options?: { idempotencyKey?: string }): Promise<T>;
};

export type PostingProgress = { attempt: number; documentId: string | null; attached: boolean };

export type PostingDeps = {
  api: XeroClient;
  /** The tenant may post to a real organisation (its operator-set switch, in production): otherwise demo only. */
  allowLive: boolean;
  referenceSearch?: boolean;
  baseUrl: string | null;
  loadFile: () => Promise<{ bytes: Uint8Array; mime: string }>;
  /** Checkpoint: the document exists in Xero (created now, or found from an earlier attempt). */
  saveDocument: (documentId: string, how: "created" | "adopted") => Promise<void>;
  saveAttached: () => Promise<void>;
};

export type PostResult =
  | { kind: "posted"; documentId: string; adopted: boolean }
  | { kind: "failed"; code: FailureCode; reason: string; xeroMessage: string | null; documentId: string | null };

type XeroDoc = { Status?: string; Total?: number | string; Reference?: string; Url?: string; DateString?: string; Date?: string; InvoiceNumber?: string; CreditNoteNumber?: string; InvoiceID?: string; CreditNoteID?: string };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEAD = new Set(["DELETED", "VOIDED"]);
const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const money = (n: number) => n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fail(code: FailureCode, detail: Record<string, string> = {}, extra: { xeroMessage?: string | null; documentId?: string | null } = {}): PostResult {
  return { kind: "failed", code, reason: FAILURE_REASON[code](detail), xeroMessage: extra.xeroMessage ?? null, documentId: extra.documentId ?? null };
}

/** Xero dates arrive as "/Date(1254268800000+0000)/" or as an ISO string; returns yyyy-mm-dd or null. */
export function xeroDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const ms = /\/Date\((-?\d+)/.exec(v);
  if (ms) return new Date(Number(ms[1])).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
}

function idOf(doc: XeroDoc, field: "InvoiceID" | "CreditNoteID"): string | null {
  const id = doc[field];
  return typeof id === "string" && GUID.test(id) ? id : null;
}

// ------------------------------------------------------------------ checks against Xero before sending

async function preflight(inv: PostableInvoice, deps: PostingDeps): Promise<PostResult | null> {
  const org = (await deps.api.get<{ Organisations?: { IsDemoCompany?: boolean; PeriodLockDate?: string; EndOfYearLockDate?: string; BaseCurrency?: string }[] }>("Organisation"))?.Organisations?.[0];
  if (!org) return fail("rejected");
  if (org.IsDemoCompany !== true && !deps.allowLive) return fail("not_demo");

  const locks = [xeroDate(org.PeriodLockDate), xeroDate(org.EndOfYearLockDate)].filter((d): d is string => d !== null).sort();
  const lock = locks[locks.length - 1];
  if (lock && inv.invoiceDate <= lock) return fail("locked_period", { date: inv.invoiceDate, lock });

  if (org.BaseCurrency !== inv.currency) {
    const cur = await deps.api.get<{ Currencies?: { Code?: string }[] }>("Currencies");
    if (!(cur?.Currencies ?? []).some((c) => c.Code === inv.currency)) return fail("currency_not_enabled", { currency: inv.currency });
  }

  try {
    const c = (await deps.api.get<{ Contacts?: { ContactStatus?: string; Name?: string }[] }>(`Contacts/${inv.contactId}`))?.Contacts?.[0];
    if (!c) return fail("contact_missing");
    if (c.ContactStatus === "ARCHIVED") return fail("contact_archived", { name: c.Name ?? "" });
  } catch (err) {
    if (err instanceof XeroRequestError && err.status === 404) return fail("contact_missing");
    throw err;
  }

  const codes = [...new Set([inv.nominal, ...inv.lines.map((l) => l.nominal ?? inv.nominal)])];
  const accounts = (await deps.api.get<{ Accounts?: { Code?: string; Status?: string }[] }>("Accounts"))?.Accounts ?? [];
  for (const code of codes) {
    const a = accounts.find((x) => x.Code === code);
    if (!a) return fail("account_missing", { code });
    if (a.Status === "ARCHIVED") return fail("account_archived", { code });
  }

  const taxTypes = [...new Set([inv.taxType, ...inv.lines.map((l) => l.taxType)].filter((t): t is string => !!t))];
  if (taxTypes.length) {
    const rates = (await deps.api.get<{ TaxRates?: { TaxType?: string; Status?: string }[] }>("TaxRates"))?.TaxRates ?? [];
    for (const t of taxTypes) if (!rates.some((r) => r.TaxType === t && r.Status === "ACTIVE")) return fail("tax_type_missing", { taxType: t });
  }
  return null;
}

// ------------------------------------------------------------------ finding a document we may already have made

type Found = { kind: "none" } | { kind: "one"; doc: XeroDoc; id: string } | { kind: "ambiguous" };

async function findExisting(inv: PostableInvoice, progress: PostingProgress, deps: PostingDeps): Promise<Found> {
  const k = xeroKind(inv.docType);
  const list = async (where: string) => ((await deps.api.get<Record<string, XeroDoc[]>>(k.endpoint, { query: { where } })) ?? {})[k.endpoint] ?? [];

  // 1. The id an earlier attempt saved.
  if (progress.documentId) {
    try {
      const doc = ((await deps.api.get<Record<string, XeroDoc[]>>(`${k.endpoint}/${progress.documentId}`)) ?? {})[k.endpoint]?.[0];
      if (doc && !DEAD.has(doc.Status ?? "")) return { kind: "one", doc, id: progress.documentId };
    } catch (err) {
      if (!(err instanceof XeroRequestError && err.status === 404)) throw err;
    }
  }

  // 2. Our Reference marker (bills only), once confirmed to work.
  if (k.type === "ACCPAY" && (deps.referenceSearch ?? REFERENCE_SEARCH_CONFIRMED)) {
    const hits = (await list(`Type=="ACCPAY" AND Reference=="${referenceFor(inv.id)}"`)).filter((d) => !DEAD.has(d.Status ?? ""));
    if (hits.length > 1) return { kind: "ambiguous" };
    if (hits.length === 1) {
      const id = idOf(hits[0], k.idField);
      if (id) return { kind: "one", doc: hits[0], id };
    }
  }

  // 3. Same contact, number, date and total.
  if (!GUID.test(inv.contactId)) return { kind: "ambiguous" };
  const [y, m, d] = inv.invoiceDate.split("-").map(Number);
  const sameDay = await list(`Type=="${k.type}" AND Contact.ContactID==guid("${inv.contactId}") AND Date==DateTime(${y}, ${m}, ${d})`);
  const matches = sameDay.filter(
    (doc) => !DEAD.has(doc.Status ?? "") && norm(doc[k.numberField]) === norm(inv.invoiceNumber) && Math.abs(Number(doc.Total ?? NaN) - expectedTotal(inv)) < 0.005,
  );
  if (matches.length === 0) return { kind: "none" };
  if (matches.length > 1) return { kind: "ambiguous" };
  const doc = matches[0];
  const ours = doc.Reference === referenceFor(inv.id) || (typeof doc.Url === "string" && doc.Url.endsWith(`/review-queue/${inv.id}`));
  const id = idOf(doc, k.idField);
  return ours && id ? { kind: "one", doc, id } : { kind: "ambiguous" };
}

// ------------------------------------------------------------------ posting

export async function postToXero(inv: PostableInvoice, progress: PostingProgress, deps: PostingDeps): Promise<PostResult> {
  const k = xeroKind(inv.docType);
  const pre = await preflight(inv, deps);
  if (pre) return pre;

  let found = await findExisting(inv, progress, deps);
  if (found.kind === "ambiguous") return fail("duplicate_ambiguous");

  let documentId: string;
  let doc: XeroDoc;
  let adopted = false;
  if (found.kind === "one") {
    documentId = found.id;
    doc = found.doc;
    adopted = documentId !== progress.documentId;
    if (adopted) await deps.saveDocument(documentId, "adopted");
  } else {
    let created: XeroDoc | undefined;
    try {
      const res = await deps.api.putJson<Record<string, XeroDoc[]>>(k.endpoint, buildXeroDocument(inv, deps.baseUrl), {
        query: { unitdp: 4 },
        idempotencyKey: `clearpost:${inv.id}:${progress.attempt}`,
      });
      created = res[k.endpoint]?.[0];
    } catch (err) {
      if (err instanceof XeroValidationError) return fail(classifyXeroMessage(err.xeroMessage), {}, { xeroMessage: err.xeroMessage });
      throw err; // no response: the next attempt looks for the document before creating
    }
    const id = created ? idOf(created, k.idField) : null;
    if (!created || !id) {
      // Xero answered without an id: look again rather than risk a second document.
      found = await findExisting(inv, progress, deps);
      if (found.kind !== "one") return fail(found.kind === "ambiguous" ? "duplicate_ambiguous" : "rejected");
      documentId = found.id;
      doc = found.doc;
    } else {
      documentId = id;
      doc = created;
    }
    await deps.saveDocument(documentId, "created");
  }

  // The total Xero shows must match the invoice; otherwise keep the draft and stop for a person.
  const xeroTotal = Number(doc.Total ?? NaN);
  if (!Number.isFinite(xeroTotal) || Math.abs(xeroTotal - expectedTotal(inv)) >= 0.005) {
    return fail("total_mismatch", { xero: Number.isFinite(xeroTotal) ? money(xeroTotal) : "unknown", ours: money(expectedTotal(inv)) }, { documentId });
  }

  if (!progress.attached) {
    const file = await deps.loadFile();
    try {
      await deps.api.putBytes(`${k.endpoint}/${documentId}/Attachments/${encodeURIComponent(attachmentName(inv, file.mime))}`, file.bytes, file.mime, {
        idempotencyKey: `clearpost:${inv.id}:${progress.attempt}:attachment`,
      });
    } catch (err) {
      if (err instanceof XeroValidationError) return fail("attachment_failed", {}, { xeroMessage: err.xeroMessage, documentId });
      throw err;
    }
    await deps.saveAttached();
  }
  return { kind: "posted", documentId, adopted };
}
