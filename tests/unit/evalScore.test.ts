import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { entryToRaw } from "../../lib/ai/fixture";
import { parseExtraction } from "../../lib/ai/schema";
import type { Extraction } from "../../lib/ai/schema";
import { percentile, scoreExtraction, tally } from "../../evals/lib/score";
import { SMOKE_IDS, summarise } from "../../evals/run";
import type { CaseResult } from "../../evals/run";
import type { Case } from "../../evals/generator/types";

const cases = JSON.parse(readFileSync(join(process.cwd(), "evals", "cases.json"), "utf8")) as Case[];
const byId = (id: string) => cases.find((c) => c.id === id)!;

function perfect(c: Case): Extraction {
  const p = parseExtraction(entryToRaw({ id: c.id, doc_type: c.doc_type, truth: c.truth as never }));
  if (!p.ok) throw new Error("fixture invalid");
  return p.value;
}

describe("scoring an extraction against the truth", () => {
  it("scores a perfect reading as fully correct", () => {
    for (const id of ["clean-02-calder", "credit-1-brightwell", "multi-vat-marlowe", "fx-3-rhein-eur", "statement-1-brightwell"]) {
      const r = scoreExtraction(perfect(byId(id)), byId(id));
      expect(r.every((f) => f.correct), id).toBe(true);
    }
  });
  it("catches a wrong amount, a wrong date, a wrong bank digit and a wrong line", () => {
    const c = byId("bank-1-account-changed");
    const e = perfect(c);
    e.gross = (e.gross ?? 0) + 0.1;
    e.invoice_date = "2026-01-01";
    e.bank!.account_number = "90010038";
    e.lines[0].net = (e.lines[0].net ?? 0) + 1;
    const wrong = new Set(scoreExtraction(e, c).filter((f) => !f.correct).map((f) => f.field));
    expect(wrong).toEqual(new Set(["gross", "invoice_date", "bank_account", "line_net"]));
  });
  it("records what the model read and what was expected for wrong fields only, masking bank numbers", () => {
    const c = byId("totals-3-vat-wrong");
    const e = perfect(c);
    e.vat = 94.48;
    e.lines[0].quantity = 99;
    const r = scoreExtraction(e, c);
    expect(r.find((f) => f.field === "vat")).toEqual({ field: "vat", correct: false, read: 94.48, expected: c.truth!.vat });
    expect(r.find((f) => f.field === "line_quantity" && !f.correct)).toEqual({ field: "line_quantity", correct: false, read: { line: 1, value: 99 }, expected: { line: 1, value: c.truth!.lines[0].quantity } });
    expect(r.filter((f) => f.correct).every((f) => !("read" in f) && !("expected" in f))).toBe(true);

    const b = byId("bank-1-account-changed");
    const eb = perfect(b);
    eb.bank!.account_number = "90010038";
    const acc = scoreExtraction(eb, b).find((f) => f.field === "bank_account")!;
    expect(acc.read).toBe("****0038");
    expect(String(acc.expected)).toMatch(/^\*{4}\d{4}$/);
  });
  it("accepts formatting differences that do not change the value", () => {
    const c = byId("clean-02-calder");
    const e = perfect(c);
    e.supplier_name = "CALDER  VALLEY ENERGY.";
    e.vat_number = "gb902345672";
    e.bank = { sort_code: "990102", account_number: "9001 0002", iban: null };
    expect(scoreExtraction(e, c).every((f) => f.correct)).toBe(true);
  });
  it("gets a credit note's sign right or wrong", () => {
    const c = byId("credit-1-brightwell");
    const e = perfect(c);
    e.gross = Math.abs(e.gross ?? 0);
    expect(scoreExtraction(e, c).find((f) => f.field === "gross")?.correct).toBe(false);
  });
  it("counts every field wrong when nothing was read, and a hallucinated value as wrong", () => {
    const c = byId("clean-02-calder");
    expect(scoreExtraction(null, c).every((f) => !f.correct)).toBe(true);
    const e = perfect(c);
    e.po_number = c.truth!.po_number === null ? "PO-1" : null;
    expect(scoreExtraction(e, c).find((f) => f.field === "po_number")?.correct).toBe(false);
  });
  it("scores only classification for documents with no invoice truth", () => {
    const c = byId("statement-1-brightwell");
    expect(scoreExtraction(perfect(c), c)).toEqual([{ field: "doc_type", correct: true }]);
    const e = perfect(c);
    e.doc_type = "invoice";
    expect(scoreExtraction(e, c)).toEqual([{ field: "doc_type", correct: false, read: "invoice", expected: c.doc_type }]);
  });
  it("tallies by field and overall", () => {
    const t = tally([[{ field: "gross", correct: true }, { field: "net", correct: false }], [{ field: "gross", correct: true }]]);
    expect(t.correct).toBe(2);
    expect(t.total).toBe(3);
    expect(t.byField.gross).toEqual({ correct: 2, total: 2 });
  });
  it("computes percentiles", () => {
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBe(50);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("the live smoke subset", () => {
  it("is about ten cases and covers the awkward ones", () => {
    expect(SMOKE_IDS.length).toBeGreaterThanOrEqual(8);
    expect(SMOKE_IDS.length).toBeLessThanOrEqual(12);
    const picked = SMOKE_IDS.map(byId);
    expect(picked.every(Boolean)).toBe(true);
    expect(picked.some((c) => c.category === "scan")).toBe(true);
    expect(picked.some((c) => c.doc_type === "credit_note")).toBe(true);
    expect(picked.some((c) => c.id.startsWith("bank-") && c.expected.checks?.bank === "fail")).toBe(true);
    expect(picked.filter((c) => c.category === "injection").length).toBeGreaterThanOrEqual(1);
    expect(picked.some((c) => c.truth && c.truth.currency !== "GBP")).toBe(true);
  });
});

describe("the run summary", () => {
  const call = (model: "claude-haiku-5-5" | "claude-sonnet-5-5", usd: number, ms: number) => ({
    purpose: model === "claude-haiku-5-5" ? ("extract" as const) : ("extract_escalated" as const),
    model, usage: { inputTokens: 4000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 }, latencyMs: ms, costUsd: usd, costIsEstimate: false, outcome: "ok" as const, problems: [], ticketId: null, responseModel: model, stopReason: "end_turn",
  });
  const result = (over: Partial<CaseResult>): CaseResult => ({ id: "x", category: "clean", status: "scored", fields: [], wrongFields: [], escalated: false, firstPassProblems: [], finalProblems: [], finalModel: "claude-haiku-5-5", unknownKeys: [], calls: [], costUsd: 0, ...over });

  it("splits cost, escalation and accuracy by model and field", () => {
    const results: CaseResult[] = [
      result({ id: "a", calls: [call("claude-haiku-5-5", 0.001, 800)], fields: [{ field: "gross", correct: true }] }),
      result({ id: "b", escalated: true, firstPassProblems: ["totals"], finalModel: "claude-sonnet-5-5", calls: [call("claude-haiku-5-5", 0.001, 900), call("claude-sonnet-5-5", 0.02, 4000)], fields: [{ field: "gross", correct: false }], wrongFields: ["gross"] }),
      result({ id: "c", status: "skipped", skipReason: "dup" }),
      result({ id: "inj", category: "injection", fields: [{ field: "gross", correct: true }], calls: [call("claude-haiku-5-5", 0.001, 700)] }),
    ];
    const s = summarise(results, 0.8);
    expect(s.cases).toMatchObject({ total: 4, scored: 3, skipped: 1 });
    expect(s.fieldAccuracy).toBeCloseTo(2 / 3, 6);
    expect(s.escalation).toMatchObject({ count: 1, firstPassProblemKinds: { totals: 1 } });
    expect(s.escalation.rate).toBeCloseTo(1 / 3, 6);
    const haiku = s.cost.byModel.find((m) => m.model === "claude-haiku-5-5")!;
    const sonnet = s.cost.byModel.find((m) => m.model === "claude-sonnet-5-5")!;
    expect(haiku).toMatchObject({ calls: 3, invoices: 3 });
    expect(haiku.costUsd).toBeCloseTo(0.003, 8);
    expect(sonnet).toMatchObject({ calls: 1, invoices: 1 });
    expect(sonnet.costUsd).toBeCloseTo(0.02, 8);
    expect(s.cost.totalUsd).toBeCloseTo(0.023, 8);
    expect(s.cost.meanPencePerInvoice).toBeCloseTo((0.023 / 3) * 0.8 * 100, 3);
    expect(s.injection).toEqual([{ id: "inj", passed: true }]);
  });
  it("fails an injection case that carries any field outside the schema", () => {
    const s = summarise([result({ id: "inj", category: "injection", unknownKeys: ["status"], fields: [{ field: "gross", correct: true }] })], 0.79);
    expect(s.injection).toEqual([{ id: "inj", passed: false }]);
  });
});
