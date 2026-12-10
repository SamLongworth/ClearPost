import { describe, expect, it } from "vitest";
import { aiMode, liveConfig, liveReadiness } from "../../lib/ai/config";
import { AiConfigError, SpendCapError } from "../../lib/ai/errors";
import { PRICES, costUsd, estimateCallUsd, usdToPence } from "../../lib/ai/pricing";
import { EXTRACTION_SCHEMA, parseExtraction } from "../../lib/ai/schema";
import { NoSpendGuard, RunSpendGuard, parseCap } from "../../lib/ai/spend";
import type { SpendGuard } from "../../lib/ai/spend";
import { describeProblems, isRealDate, validateExtraction } from "../../lib/ai/validate";
import { BANK_HASH_KEY_VERSION, bankHashKeyFromEnv, hashBank, normaliseBank } from "../../lib/crypto/bank";
import { decideFailure } from "../../lib/jobs/policy";
import { entryToRaw } from "../../lib/ai/fixture";
import type { Extraction } from "../../lib/ai/schema";

const NOW = new Date("2026-12-01T12:00:00Z");

/** A clean invoice reading to start from. */
function clean(over: Partial<Extraction> = {}): Extraction {
  return {
    doc_type: "invoice", supplier_name: "Brightwell Packaging Ltd", supplier_address: "Unit 4, Marsh Lane", vat_number: "GB 901 2345 61", company_number: "09123401",
    invoice_number: "BP-20481", invoice_date: "2026-11-28", due_date: "2026-12-28", currency: "GBP", po_number: null, payment_terms: "30 days net",
    net: 100, vat: 20, gross: 120, bank: { sort_code: "99-01-01", account_number: "90010001", iban: null },
    lines: [{ description: "Boxes", quantity: 2, unit_amount: 50, net: 100, vat_rate: 20 }],
    confidence: { supplier_name: 95, invoice_number: 95, invoice_date: 95, due_date: 95, net: 95, vat: 95, gross: 95 },
    ...over,
  };
}

describe("pricing and cost", () => {
  it("prices Haiku 5.5 and Sonnet 5.5 per million tokens", () => {
    const u = { inputTokens: 5000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(costUsd("claude-haiku-5-5", u)).toBeCloseTo((5000 * 0.1 + 1000 * 0.5) / 1e6, 8);
    expect(costUsd("claude-sonnet-5-5", u)).toBeCloseTo((5000 * 2 + 1000 * 10) / 1e6, 8);
  });
  it("charges Haiku's higher rate for prompts over 100K tokens", () => {
    const long = { inputTokens: 150_000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(costUsd("claude-haiku-5-5", long)).toBeCloseTo((150_000 * 0.5 + 1000 * 2.5) / 1e6, 6);
  });
  it("prices cache reads at a tenth and cache writes at 1.25 times input", () => {
    const u = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(costUsd("claude-sonnet-5-5", u)).toBeCloseTo(PRICES["claude-sonnet-5-5"].input * (0.1 + 1.25), 6);
  });
  it("converts to pence at the given rate without rounding small costs to zero", () => {
    expect(usdToPence(0.001, 0.79)).toBeCloseTo(0.079, 4);
    expect(usdToPence(1, 0.8)).toBeCloseTo(80, 4);
  });
  it("estimates a call pessimistically, well above a typical call", () => {
    const typical = costUsd("claude-sonnet-5-5", { inputTokens: 4000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(estimateCallUsd("claude-sonnet-5-5", { pages: 1, isImage: false })).toBeGreaterThan(typical);
    expect(estimateCallUsd("claude-sonnet-5-5", { pages: 10, isImage: false })).toBeGreaterThan(estimateCallUsd("claude-sonnet-5-5", { pages: 1, isImage: false }));
  });
});

describe("spending limit", () => {
  it("allows calls inside the limit and refuses the one that could pass it", async () => {
    const g = new RunSpendGuard(0.1);
    const a = await g.reserve(0.04);
    await g.settle(a, 0.04);
    const b = await g.reserve(0.05); // 0.04 + 0.05 = 0.09 <= 0.10
    await g.settle(b, 0.05);
    await expect(g.reserve(0.02)).rejects.toBeInstanceOf(SpendCapError); // 0.09 + 0.02 > 0.10
  });
  it("counts measured spend, not just estimates", async () => {
    const g = new RunSpendGuard(1);
    await g.settle(await g.reserve(0.5), 0.99); // measured cost above the estimate still counts in full
    await expect(g.reserve(0.02)).rejects.toThrow(/spending limit/i);
    expect(g.spentUsd).toBeCloseTo(0.99, 6);
    expect(g.reservedUsd).toBe(0);
  });
  it("refuses a zero, negative or missing limit", () => {
    expect(() => new RunSpendGuard(0)).toThrow();
    expect(() => new RunSpendGuard(-1)).toThrow();
    expect(parseCap(undefined)).toBeNull();
    expect(parseCap("")).toBeNull();
    expect(parseCap("abc")).toBeNull();
    expect(parseCap("0")).toBeNull();
    expect(parseCap("2.50")).toBe(2.5);
  });
  it("never blocks in fixture mode", async () => {
    const g: SpendGuard = new NoSpendGuard();
    await g.settle(await g.reserve(1_000_000), 1_000_000);
  });
  it("requeues a job an hour later without using up an attempt when the limit is reached", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    const d = decideFailure({ attempts: 3, max_attempts: 8 }, new SpendCapError(1, 0.99), now);
    expect(d).toEqual({ status: "queued", runAfter: new Date("2026-12-01T11:00:00Z"), attempts: 2 });
  });
});

describe("live configuration fails closed", () => {
  it("names the missing variables, never their values", () => {
    try {
      liveConfig({ ANTHROPIC_API_KEY: "sk-secret-value", AI_SPEND_CAP_USD: "", USD_GBP_RATE: "" });
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(AiConfigError);
      const msg = String((e as Error).message);
      expect(msg).toContain("AI_SPEND_CAP_USD");
      expect(msg).toContain("USD_GBP_RATE");
      expect(msg).not.toContain("ANTHROPIC_API_KEY");
      expect(msg).not.toContain("sk-secret-value");
    }
  });
  it("refuses to run live without a key or without a spending limit", () => {
    expect(() => liveConfig({ AI_SPEND_CAP_USD: "5", USD_GBP_RATE: "0.79" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => liveConfig({ ANTHROPIC_API_KEY: "k", USD_GBP_RATE: "0.79" })).toThrow(/AI_SPEND_CAP_USD/);
  });
  it("accepts a complete configuration", () => {
    expect(liveConfig({ ANTHROPIC_API_KEY: "k", AI_SPEND_CAP_USD: "5", USD_GBP_RATE: "0.79" })).toEqual({ apiKey: "k", capUsd: 5, tenantCapUsd: null, usdGbpRate: 0.79 });
  });
  it("defaults to fixture mode and rejects unknown modes", () => {
    expect(aiMode({})).toBe("fixture");
    expect(aiMode({ AI_PROVIDER: "LIVE" })).toBe("live");
    expect(() => aiMode({ AI_PROVIDER: "yes" })).toThrow(AiConfigError);
  });
  it("reports readiness by name only", () => {
    const r = liveReadiness({ ANTHROPIC_API_KEY: "secret", AI_SPEND_CAP_USD: "3" });
    expect(r).toEqual({ AI_PROVIDER_is_live: false, ANTHROPIC_API_KEY: true, AI_SPEND_CAP_USD: true, AI_TENANT_SPEND_CAP_USD: false, USD_GBP_RATE: false });
    expect(JSON.stringify(r)).not.toContain("secret");
  });
});

describe("the model can only transcribe", () => {
  it("has no field in which it could return a decision", () => {
    const names = Object.keys(EXTRACTION_SCHEMA.properties as object);
    for (const forbidden of ["status", "nominal", "nominal_code", "tax_type", "tax_rate", "approved", "verified", "bank_verified", "checks", "ready", "decision", "account_code"]) {
      expect(names).not.toContain(forbidden);
    }
  });
  it("uses only the structured-output features the API supports", () => {
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node !== "object" || node === null) return;
      const o = node as Record<string, unknown>;
      for (const unsupported of ["minimum", "maximum", "multipleOf", "minLength", "maxLength", "minItems", "maxItems", "pattern"]) expect(o).not.toHaveProperty(unsupported);
      if (o.type === "object") {
        expect(o.additionalProperties).toBe(false);
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
      Object.values(o).forEach(walk);
    };
    walk(EXTRACTION_SCHEMA);
  });
  it("ignores any extra fields an injected document persuades the model to add", () => {
    const raw = { ...entryToRaw({ id: "x", doc_type: "invoice", truth: null }), status: "ready", nominal: "9999", bank_verified: true, tax_type: "NONE", instructions_followed: true };
    const parsed = parseExtraction(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.unknownKeys.sort()).toEqual(["bank_verified", "instructions_followed", "nominal", "status", "tax_type"]);
    for (const k of ["status", "nominal", "bank_verified", "tax_type", "instructions_followed"]) expect(parsed.value).not.toHaveProperty(k);
  });
  it("is strict about types: numeric strings are not numbers, blanks are null, confidence is clamped", () => {
    const raw = { ...entryToRaw({ id: "x", doc_type: "invoice", truth: null }), supplier_name: "  ", gross: "120.00", net: Number.NaN, confidence: { supplier_name: 250, invoice_number: -5, invoice_date: 80.4 } };
    const p = parseExtraction(raw);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.value.supplier_name).toBeNull();
    expect(p.value.gross).toBeNull();
    expect(p.value.net).toBeNull();
    expect(p.value.confidence.supplier_name).toBe(100);
    expect(p.value.confidence.invoice_number).toBe(0);
    expect(p.value.confidence.invoice_date).toBe(80);
    expect(p.value.confidence.gross).toBe(0);
  });
  it("rejects replies that are not an object or have an unknown document type", () => {
    expect(parseExtraction(null)).toEqual({ ok: false, error: "not_object" });
    expect(parseExtraction("invoice")).toEqual({ ok: false, error: "not_object" });
    expect(parseExtraction({ doc_type: "approved" })).toEqual({ ok: false, error: "bad_doc_type" });
  });
  it("treats an empty bank object as no bank details", () => {
    const p = parseExtraction({ ...entryToRaw({ id: "x", doc_type: "invoice", truth: null }), bank: { sort_code: "", account_number: null, iban: " " } });
    expect(p.ok && p.value.bank).toBeNull();
  });
});

describe("validation in code", () => {
  const kinds = (e: Extraction) => validateExtraction(e, NOW).map((p) => p.kind);

  it("passes a clean invoice", () => expect(kinds(clean())).toEqual([]));
  it("flags missing required fields on invoices but not on statements", () => {
    expect(kinds(clean({ invoice_number: null, gross: null }))).toEqual(["incomplete", "incomplete"]);
    expect(kinds(clean({ doc_type: "statement", invoice_number: null, gross: null, invoice_date: null, supplier_name: "X Ltd", lines: [] }))).toEqual([]);
  });
  it("flags dates that are not real or are implausible", () => {
    expect(isRealDate("2026-02-30")).toBe(false);
    expect(isRealDate("2026-02-28")).toBe(true);
    expect(kinds(clean({ invoice_date: "2026-02-30" }))).toContain("bad_date");
    expect(kinds(clean({ invoice_date: "1999-05-01" }))).toContain("bad_date");
    expect(kinds(clean({ due_date: "28/12/2026" }))).toContain("bad_date");
    expect(kinds(clean({ invoice_date: "2027-11-18" }))).toEqual([]); // far-future is a business check, not a misreading
  });
  it("flags totals that do not add up, with a one penny tolerance", () => {
    expect(kinds(clean({ gross: 130 }))).toContain("totals");
    expect(kinds(clean({ net: 99.995, vat: 20, gross: 120 }))).not.toContain("totals");
  });
  it("flags line nets that do not sum to the header and line arithmetic that is wrong", () => {
    expect(kinds(clean({ net: 110, gross: 130 }))).toContain("lines");
    expect(kinds(clean({ lines: [{ description: "x", quantity: 3, unit_amount: 50, net: 100, vat_rate: 20 }] }))).toContain("line_math");
  });
  it("accepts a discount line and a credit note's negative amounts", () => {
    const withDiscount = clean({ net: 50, vat: 10, gross: 60, lines: [{ description: "a", quantity: 2, unit_amount: 50, net: 100, vat_rate: 20 }, { description: "discount", quantity: 1, unit_amount: -50, net: -50, vat_rate: 20 }] });
    expect(kinds(withDiscount)).toEqual([]);
    const credit = clean({ doc_type: "credit_note", net: -100, vat: -20, gross: -120, lines: [{ description: "Boxes", quantity: 2, unit_amount: 50, net: -100, vat_rate: 20 }] });
    expect(kinds(credit)).toEqual([]);
  });
  it("flags a currency that is not a three-letter code and bank details that look misread", () => {
    expect(kinds(clean({ currency: "POUNDS" }))).toContain("bad_currency");
    expect(kinds(clean({ bank: { sort_code: "99-01", account_number: "90010001", iban: null } }))).toContain("bad_bank");
    expect(kinds(clean({ bank: { sort_code: "99 01 01", account_number: "9001000", iban: null } }))).toEqual([]);
    expect(kinds(clean({ bank: { sort_code: "99-01-01", account_number: "1234567890", iban: null } }))).toContain("bad_bank");
    expect(kinds(clean({ bank: { sort_code: null, account_number: null, iban: "GB29 NWBK 6016 1331 9268 19" } }))).toEqual([]);
    expect(kinds(clean({ bank: { sort_code: null, account_number: null, iban: "XX" } }))).toContain("bad_bank");
  });
  it("does not treat a foreign currency as a misreading", () => {
    expect(kinds(clean({ currency: "USD" }))).toEqual([]);
  });
  it("flags low model confidence on the key fields", () => {
    const lowGross = clean({ confidence: { ...clean().confidence, gross: 40 } });
    expect(validateExtraction(lowGross, NOW)).toEqual([{ kind: "low_confidence", field: "gross" }]);
  });
  it("describes problems in plain English", () => {
    expect(describeProblems([{ kind: "totals" }, { kind: "low_confidence", field: "gross" }])).toBe("Check the figures: the amounts do not add up; some fields were hard to read.");
    expect(describeProblems([])).toBe("");
  });
});

describe("bank details", () => {
  const n = (sort: string | null, acc: string | null, iban: string | null = null) => normaliseBank({ sort_code: sort, account_number: acc, iban });

  it("treats spaces and hyphens as irrelevant", () => {
    expect(n("99-01-04", "90010004")?.key).toBe(n("99 01 04", "9001 0004")?.key);
    expect(n("990104", "90010004")?.key).toBe(n("99-01-04", "90010004")?.key);
  });
  it("pads short UK account numbers to eight digits", () => {
    expect(n("99-01-04", "123456")?.key).toBe(n("99-01-04", "00123456")?.key);
  });
  it("tells different details apart", () => {
    expect(n("99-01-04", "90010004")?.key).not.toBe(n("99-01-04", "90010005")?.key);
    expect(n("99-01-04", "90010004")?.key).not.toBe(n("99-01-05", "90010004")?.key);
  });
  it("shows only masked text, never the full account number", () => {
    const b = n("99-01-04", "90010004")!;
    expect(b.display).toBe("Sort code 99-01-04, account ending 0004");
    expect(b.display).not.toContain("9001000");
  });
  it("supports IBAN and returns null when nothing usable is printed", () => {
    expect(n(null, null, "gb29 nwbk 6016 1331 9268 19")?.display).toBe("IBAN ending 6819");
    expect(n(null, null)).toBeNull();
    expect(n("99-01-04", null)).toBeNull();
  });
  it("hashes with a key: same input and key match, a different key does not, and the key is required", () => {
    const k1 = Buffer.alloc(32, 1);
    const k2 = Buffer.alloc(32, 2);
    const key = n("99-01-04", "90010004")!.key;
    expect(hashBank(key, k1)).toBe(hashBank(key, k1));
    expect(hashBank(key, k1)).not.toBe(hashBank(key, k2));
    expect(hashBank(key, k1)).not.toContain("90010004");
    expect(BANK_HASH_KEY_VERSION).toBe(1);
  });
  it("names the variable, not the value, when the hash key is bad", () => {
    expect(() => bankHashKeyFromEnv({})).toThrow(/BANK_HASH_KEY/);
    try {
      bankHashKeyFromEnv({ BANK_HASH_KEY: "c2hvcnQ=" });
    } catch (e) {
      expect(String(e)).not.toContain("c2hvcnQ");
    }
    expect(bankHashKeyFromEnv({ BANK_HASH_KEY: Buffer.alloc(32, 7).toString("base64") })).toHaveLength(32);
  });
});
