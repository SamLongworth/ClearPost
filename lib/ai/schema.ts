// The shape the model must return, and the strict parser that turns its reply into trusted data.
//
// The model only TRANSCRIBES. There is deliberately no field for a decision: nothing here can carry a
// status, a check result, a tax type, a nominal code, "approved" or "verified". parseExtraction builds a
// fresh object from the fields below and ignores everything else the reply contains.

export type DocType = "invoice" | "credit_note" | "statement" | "other";
export const DOC_TYPES: DocType[] = ["invoice", "credit_note", "statement", "other"];

export type BankRaw = { sort_code: string | null; account_number: string | null; iban: string | null };
export type LineRaw = { description: string | null; quantity: number | null; unit_amount: number | null; net: number | null; vat_rate: number | null };

export const CONFIDENCE_FIELDS = ["supplier_name", "invoice_number", "invoice_date", "due_date", "net", "vat", "gross"] as const;
export type ConfidenceField = (typeof CONFIDENCE_FIELDS)[number];

export type Extraction = {
  doc_type: DocType;
  supplier_name: string | null;
  supplier_address: string | null;
  vat_number: string | null;
  company_number: string | null;
  invoice_number: string | null;
  invoice_date: string | null; // YYYY-MM-DD
  due_date: string | null;
  currency: string | null; // ISO 4217
  po_number: string | null;
  payment_terms: string | null;
  net: number | null;
  vat: number | null;
  gross: number | null;
  bank: BankRaw | null;
  lines: LineRaw[];
  confidence: Record<ConfidenceField, number>; // 0 to 100, the model's own view; advisory only
};

// ---------------------------------------------------------------- JSON Schema sent to the model
// (Structured outputs support a subset: anyOf for nullable, additionalProperties false, no numeric or length limits.)
//
// The API limits a schema to 16 parameters with union types (anyOf, type arrays, nullable enums), because
// each one multiplies the cost of compiling the schema. So only NUMBERS are nullable here (null = not
// printed). Text and dates are plain strings where "" means not printed, and bank is always an object with
// "" for missing parts. Dates carry no `format`, so "" stays allowed; code checks every date. The parser
// turns "" back into null and never fills in a value. A test fails if the union count passes the limit.

type Schema = Record<string, unknown>;
export const MAX_SCHEMA_UNIONS = 16;
const nullable = (s: Schema): Schema => ({ anyOf: [s, { type: "null" }] });
const str: Schema = { type: "string" };
const num = nullable({ type: "number" });

const obj = (properties: Record<string, Schema>): Schema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const EXTRACTION_SCHEMA: Schema = obj({
  doc_type: { type: "string", enum: DOC_TYPES },
  supplier_name: str,
  supplier_address: str,
  vat_number: str,
  company_number: str,
  invoice_number: str,
  invoice_date: str,
  due_date: str,
  currency: str,
  po_number: str,
  payment_terms: str,
  net: num,
  vat: num,
  gross: num,
  bank: obj({ sort_code: str, account_number: str, iban: str }),
  lines: { type: "array", items: obj({ description: str, quantity: num, unit_amount: num, net: num, vat_rate: num }) },
  confidence: obj(Object.fromEntries(CONFIDENCE_FIELDS.map((f) => [f, { type: "integer" }]))),
});

/**
 * Counts every parameter that is a union in the API's sense: an anyOf/oneOf, a `type` given as an array,
 * or an enum or const that allows null. Each is counted once wherever it appears (a union inside array
 * items counts once, as in the schema).
 */
export function countSchemaUnions(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((t: number, n) => t + countSchemaUnions(n), 0);
  if (typeof node !== "object" || node === null) return 0;
  const o = node as Record<string, unknown>;
  let own = 0;
  if (Array.isArray(o.anyOf) || Array.isArray(o.oneOf)) own = 1;
  else if (Array.isArray(o.type)) own = 1;
  else if (Array.isArray(o.enum) && o.enum.includes(null)) own = 1;
  else if ("const" in o && o.const === null) own = 1;
  return own + Object.values(o).reduce((t: number, v) => t + countSchemaUnions(v), 0);
}

// ---------------------------------------------------------------- strict parsing

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Characters a Postgres text or jsonb column refuses (NUL, other controls, unpaired surrogates). */
const UNSTORABLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function text(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(UNSTORABLE, "").trim();
  return t === "" ? null : t.slice(0, 500);
}

function number(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export type ParseResult = { ok: true; value: Extraction; unknownKeys: string[] } | { ok: false; error: "not_object" | "bad_doc_type" };

export function parseExtraction(raw: unknown): ParseResult {
  if (!isObj(raw)) return { ok: false, error: "not_object" };
  const docType = DOC_TYPES.find((d) => d === raw.doc_type);
  if (!docType) return { ok: false, error: "bad_doc_type" };

  const known = new Set(Object.keys(EXTRACTION_SCHEMA.properties as object));
  const unknownKeys = Object.keys(raw).filter((k) => !known.has(k));

  const bankIn = isObj(raw.bank) ? raw.bank : null;
  const bank: BankRaw | null = bankIn
    ? { sort_code: text(bankIn.sort_code), account_number: text(bankIn.account_number), iban: text(bankIn.iban) }
    : null;
  const hasBank = bank && (bank.sort_code || bank.account_number || bank.iban);

  const linesIn = Array.isArray(raw.lines) ? raw.lines.filter(isObj) : [];
  const lines: LineRaw[] = linesIn.slice(0, 200).map((l) => ({
    description: text(l.description),
    quantity: number(l.quantity),
    unit_amount: number(l.unit_amount),
    net: number(l.net),
    vat_rate: number(l.vat_rate),
  }));

  const confIn = isObj(raw.confidence) ? raw.confidence : {};
  const confidence = Object.fromEntries(
    CONFIDENCE_FIELDS.map((f) => {
      const n = number(confIn[f]);
      return [f, n === null ? 0 : Math.max(0, Math.min(100, Math.round(n)))];
    }),
  ) as Record<ConfidenceField, number>;

  return {
    ok: true,
    unknownKeys,
    value: {
      doc_type: docType,
      supplier_name: text(raw.supplier_name),
      supplier_address: text(raw.supplier_address),
      vat_number: text(raw.vat_number),
      company_number: text(raw.company_number),
      invoice_number: text(raw.invoice_number),
      invoice_date: text(raw.invoice_date),
      due_date: text(raw.due_date),
      currency: text(raw.currency)?.toUpperCase() ?? null,
      po_number: text(raw.po_number),
      payment_terms: text(raw.payment_terms),
      net: number(raw.net),
      vat: number(raw.vat),
      gross: number(raw.gross),
      bank: hasBank ? bank : null,
      lines,
      confidence,
    },
  };
}
