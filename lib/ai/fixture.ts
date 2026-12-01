import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sha256Hex } from "../intake/hash.ts";
import type { ExtractionProvider, ProviderCall, ProviderResult } from "./provider.ts";
import { ZERO_USAGE } from "./provider.ts";
import type { Usage } from "./pricing.ts";
import { CONFIDENCE_FIELDS } from "./schema.ts";
import type { DocType } from "./schema.ts";

/*
  The fixture provider replays recorded results instead of calling a model, so everything can be built and
  tested without spending anything. It looks a file up by its SHA-256 in evals/fixtures/index.json (written
  by `npm run eval:generate`) and returns the ground-truth reading, in the exact shape the model returns.
  A file that is not in the index gets no result, like a document the model could not read.
*/

type TruthLike = {
  doc_type: "invoice" | "credit_note";
  supplier_name: string;
  supplier_address: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  po_number: string | null;
  payment_terms: string | null;
  vat_number: string | null;
  company_number: string | null;
  net: number;
  vat: number;
  gross: number;
  bank: { sort_code: string; account_number: string } | null;
  lines: { description: string; quantity: number; unit_amount: number; vat_rate: number; net: number; vat: number }[];
};

/** `nominal` is the code a perfect coding model would choose for this document (AI-coded cases only). */
export type FixtureEntry = { id: string; doc_type: DocType; truth: TruthLike | null; nominal?: string | null };
export type FixtureIndex = Record<string, FixtureEntry>;

export function loadFixtureIndex(path = process.env.AI_FIXTURE_INDEX ?? join(process.cwd(), "evals", "fixtures", "index.json")): FixtureIndex {
  try {
    // Fixture mode is for development and tests only (it is refused in production). The path is chosen at run time.
    return JSON.parse(readFileSync(/*turbopackIgnore: true*/ path, "utf8")) as FixtureIndex;
  } catch {
    throw new Error("The fixture index is missing. Run: npm run eval:generate");
  }
}

/**
 * What a perfect model would return for this entry, in the same shape the live model must use: text and
 * dates that are not printed are "", numbers that are not printed are null, bank is always an object.
 */
export function entryToRaw(entry: FixtureEntry): Record<string, unknown> {
  const confidence = Object.fromEntries(CONFIDENCE_FIELDS.map((f) => [f, 98]));
  const s = (v: string | null | undefined) => v ?? "";
  const noBank = { sort_code: "", account_number: "", iban: "" };
  const t = entry.truth;
  if (!t) {
    return {
      doc_type: entry.doc_type, supplier_name: "", supplier_address: "", vat_number: "", company_number: "", invoice_number: "",
      invoice_date: "", due_date: "", currency: "", po_number: "", payment_terms: "", net: null, vat: null, gross: null,
      bank: noBank, lines: [], confidence,
    };
  }
  return {
    doc_type: entry.doc_type,
    supplier_name: s(t.supplier_name),
    supplier_address: s(t.supplier_address),
    vat_number: s(t.vat_number),
    company_number: s(t.company_number),
    invoice_number: s(t.invoice_number),
    invoice_date: s(t.invoice_date),
    due_date: s(t.due_date),
    currency: s(t.currency),
    po_number: s(t.po_number),
    payment_terms: s(t.payment_terms),
    net: t.net,
    vat: t.vat,
    gross: t.gross,
    bank: t.bank ? { sort_code: t.bank.sort_code, account_number: t.bank.account_number, iban: "" } : noBank,
    lines: t.lines.map((l) => ({ description: s(l.description), quantity: l.quantity, unit_amount: l.unit_amount, net: l.net, vat_rate: l.vat_rate })),
    confidence,
  };
}

export type FixtureOptions = {
  /** Test hook: alter or replace what the "model" returns, per call. */
  transform?: (call: ProviderCall, raw: Record<string, unknown>, entry: FixtureEntry) => unknown;
  /** Simulated token usage per call (default none, so fixture mode records zero cost). */
  usage?: (call: ProviderCall) => Usage;
};

export function createFixtureProvider(index: FixtureIndex | (() => FixtureIndex), options: FixtureOptions = {}): ExtractionProvider {
  let cached: FixtureIndex | null = typeof index === "function" ? null : index;
  return {
    name: "fixture",
    async extract(call: ProviderCall): Promise<ProviderResult> {
      cached ??= (index as () => FixtureIndex)();
      const entry = cached[sha256Hex(call.bytes)];
      const usage = options.usage?.(call) ?? ZERO_USAGE;
      if (!entry) return { rawJson: null, stopReason: "end_turn", usage, latencyMs: 0, responseModel: call.model, rawStopReason: "end_turn" };
      const raw = entryToRaw(entry);
      const out = options.transform ? options.transform(call, raw, entry) : raw;
      return { rawJson: out, stopReason: "end_turn", usage, latencyMs: 0, responseModel: call.model, rawStopReason: "end_turn" };
    },
  };
}
