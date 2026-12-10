import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAll } from "../../evals/generator/generate";
import type { Case } from "../../evals/generator/types";
import { SpendCapError } from "../../lib/ai/errors";
import { ExtractionInterrupted, extractDocument } from "../../lib/ai/extract";
import { createFixtureProvider, loadFixtureIndex } from "../../lib/ai/fixture";
import type { FixtureOptions } from "../../lib/ai/fixture";
import { costUsd } from "../../lib/ai/pricing";
import type { ModelId } from "../../lib/ai/pricing";
import type { ExtractionProvider, ProviderCall, ProviderResult } from "../../lib/ai/provider";
import { NoSpendGuard, RunSpendGuard } from "../../lib/ai/spend";

let dir = "";
let cases: Case[] = [];
const bytesOf = (id: string) => new Uint8Array(readFileSync(join(dir, cases.find((c) => c.id === id)!.file)));
const input = (id: string) => ({ bytes: bytesOf(id), mime: "application/pdf" as const, pages: 1 });
const deps = (options: FixtureOptions = {}, guard = new NoSpendGuard()) => ({
  provider: createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json")), options),
  guard,
  now: () => new Date("2026-12-01T12:00:00Z"),
});
/** Simulated token usage so cost arithmetic is exercised without any real call. */
const usage = (call: ProviderCall) =>
  call.model === "claude-haiku-5-5"
    ? { inputTokens: 4000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0 }
    : { inputTokens: 4200, outputTokens: 1100, cacheReadTokens: 0, cacheWriteTokens: 0 };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "clearpost-extract-"));
  cases = (await generateAll(dir)).cases;
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("reading a clean document", () => {
  it("uses one cheap call and does not escalate", async () => {
    const out = await extractDocument(input("clean-02-calder"), deps({ usage }));
    expect(out.escalated).toBe(false);
    expect(out.calls).toHaveLength(1);
    expect(out.calls[0]).toMatchObject({ purpose: "extract", model: "claude-haiku-5-5", outcome: "ok" });
    expect(out.finalModel).toBe("claude-haiku-5-5");
    expect(out.problems).toEqual([]);
    expect(out.extraction?.supplier_name).toBe("Calder Valley Energy");
    expect(out.calls[0].costUsd).toBeCloseTo(costUsd("claude-haiku-5-5", usage({ model: "claude-haiku-5-5" } as ProviderCall)), 8);
  });

  it("sends the provider only the file, its type, the model and the effort: no tenant data", async () => {
    const seen: ProviderCall[] = [];
    const spy: ExtractionProvider = {
      name: "fixture",
      async extract(call) {
        seen.push(call);
        return createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json"))).extract(call);
      },
    };
    await extractDocument(input("clean-01-brightwell"), { provider: spy, guard: new NoSpendGuard() });
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0]).sort()).toEqual(["bytes", "effort", "mime", "model"]);
  });

  it("keeps credit note amounts negative", async () => {
    const out = await extractDocument(input("credit-1-brightwell"), deps());
    expect(out.extraction?.doc_type).toBe("credit_note");
    expect(out.extraction!.gross).toBeLessThan(0);
    expect(out.extraction!.lines.every((l) => (l.net ?? 0) < 0)).toBe(true);
  });

  it("classifies statements and other documents without needing invoice fields", async () => {
    const out = await extractDocument(input("statement-1-brightwell"), deps());
    expect(out.extraction?.doc_type).toBe("statement");
    expect(out.problems).toEqual([]);
    expect(out.escalated).toBe(false);
  });
});

describe("escalation to the stronger model", () => {
  const misread: FixtureOptions["transform"] = (call, raw) => (call.model === "claude-haiku-5-5" ? { ...raw, gross: Number(raw.gross) + 10 } : raw);

  it("retries once on Sonnet when the cheap reading fails validation, and uses the better reading", async () => {
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: misread, usage }));
    expect(out.escalated).toBe(true);
    expect(out.calls.map((c) => [c.purpose, c.model, c.outcome])).toEqual([
      ["extract", "claude-haiku-5-5", "invalid"],
      ["extract_escalated", "claude-sonnet-5-5", "ok"],
    ]);
    expect(out.firstPassProblems.map((p) => p.kind)).toContain("totals");
    expect(out.problems).toEqual([]);
    expect(out.finalModel).toBe("claude-sonnet-5-5");
    expect(out.calls.reduce((t, c) => t + c.costUsd, 0)).toBeGreaterThan(out.calls[0].costUsd);
  });

  it("does not retry more than once, and keeps the remaining problems visible", async () => {
    const alwaysWrong: FixtureOptions["transform"] = (_c, raw) => ({ ...raw, gross: Number(raw.gross) + 10 });
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: alwaysWrong }));
    expect(out.calls).toHaveLength(2);
    expect(out.problems.map((p) => p.kind)).toContain("totals");
    expect(out.finalModel).toBe("claude-sonnet-5-5");
  });

  it("escalates when the cheap model returns something that is not valid JSON", async () => {
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: (c, raw) => (c.model === "claude-haiku-5-5" ? "not json at all" : raw) }));
    expect(out.firstPassProblems).toEqual([{ kind: "schema" }]);
    expect(out.escalated).toBe(true);
    expect(out.extraction).not.toBeNull();
  });

  it("escalates on low model confidence", async () => {
    const lowConf: FixtureOptions["transform"] = (c, raw) =>
      c.model === "claude-haiku-5-5" ? { ...raw, confidence: { ...(raw.confidence as object), gross: 30 } } : raw;
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: lowConf }));
    expect(out.firstPassProblems).toEqual([{ kind: "low_confidence", field: "gross" }]);
    expect(out.escalated).toBe(true);
  });

  it("falls back to the first reading if the second reply is unusable", async () => {
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: (c, raw) => (c.model === "claude-haiku-5-5" ? { ...raw, gross: Number(raw.gross) + 10 } : null) }));
    expect(out.extraction).not.toBeNull();
    expect(out.finalModel).toBe("claude-haiku-5-5");
    expect(out.problems.map((p) => p.kind)).toContain("totals");
  });

  it("reports a document nobody could read as unread, with both calls recorded", async () => {
    const unknown = { bytes: new Uint8Array([1, 2, 3, 4]), mime: "application/pdf" as const, pages: 1 };
    const out = await extractDocument(unknown, deps({ usage }));
    expect(out.extraction).toBeNull();
    expect(out.finalModel).toBeNull();
    expect(out.calls).toHaveLength(2);
    expect(out.declined).toBe(false);
  });
});

describe("refusals", () => {
  const refusing = (models: ModelId[]): ExtractionProvider => ({
    name: "fixture",
    async extract(call): Promise<ProviderResult> {
      if (models.includes(call.model)) return { rawJson: null, stopReason: "refusal", usage: usage(call), latencyMs: 1 };
      return createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json"))).extract(call);
    },
  });
  const run = (models: ModelId[]) => extractDocument(input("clean-02-calder"), { provider: refusing(models), guard: new NoSpendGuard() });

  it("tries the stronger model when the cheap one declines", async () => {
    const out = await run(["claude-haiku-5-5"]);
    expect(out.calls.map((c) => c.outcome)).toEqual(["refusal", "ok"]);
    expect(out.extraction).not.toBeNull();
    expect(out.declined).toBe(false);
  });
  it("reports the document as declined when both decline, never as read", async () => {
    const out = await run(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(out.extraction).toBeNull();
    expect(out.declined).toBe(true);
    expect(out.calls.map((c) => c.outcome)).toEqual(["refusal", "refusal"]);
  });
  it("treats a truncated reply as a problem", async () => {
    const truncating: ExtractionProvider = {
      name: "fixture",
      async extract(call) {
        return { rawJson: { doc_type: "invoice" }, stopReason: "max_tokens", usage: usage(call), latencyMs: 1 };
      },
    };
    const out = await extractDocument(input("clean-02-calder"), { provider: truncating, guard: new NoSpendGuard() });
    expect(out.firstPassProblems).toEqual([{ kind: "truncated" }]);
  });
});

describe("the spending limit stops calls before they are made", () => {
  it("makes no call at all when even the first would pass the limit", async () => {
    let called = 0;
    const counting: ExtractionProvider = { name: "fixture", async extract(c) { called++; return createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json"))).extract(c); } };
    const err = await extractDocument(input("clean-02-calder"), { provider: counting, guard: new RunSpendGuard(0.0001) }).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractionInterrupted);
    expect(err.reason).toBeInstanceOf(SpendCapError);
    expect(err.calls).toHaveLength(0);
    expect(called).toBe(0);
  });

  it("stops before the stronger retry if that would pass the limit, keeping the first call's cost", async () => {
    // Enough for a Haiku call, not for a Sonnet one.
    const guard = new RunSpendGuard(0.02);
    const misread: FixtureOptions["transform"] = (c, raw) => (c.model === "claude-haiku-5-5" ? { ...raw, gross: Number(raw.gross) + 10 } : raw);
    // Review Tier 2 (T2.11): the paid first reading is kept, problems and all (so the invoice goes to review),
    // instead of being thrown away and paid for again on every retry.
    const out = await extractDocument(input("clean-02-calder"), { ...deps({ transform: misread, usage }), guard });
    expect(out.escalationInterrupted).toBe(true);
    expect(out.calls).toHaveLength(1);
    expect(out.calls[0].model).toBe("claude-haiku-5-5");
    expect(out.finalModel).toBe("claude-haiku-5-5");
    expect(out.extraction).not.toBeNull();
    expect(out.problems.length).toBeGreaterThan(0);
    expect(guard.spentUsd).toBeCloseTo(out.calls[0].costUsd, 8);
  });

  it("keeps the first call's cost when the second call fails outright", async () => {
    let n = 0;
    const flaky: ExtractionProvider = {
      name: "fixture",
      async extract(call) {
        if (++n === 2) throw new Error("network down");
        return createFixtureProvider(() => loadFixtureIndex(join(dir, "index.json")), { usage, transform: (_c, raw) => ({ ...raw, gross: Number(raw.gross) + 10 }) }).extract(call);
      },
    };
    const out = await extractDocument(input("clean-02-calder"), { provider: flaky, guard: new NoSpendGuard() });
    expect(out.escalationInterrupted).toBe(true);
    expect(out.calls).toHaveLength(1); // the failed call was not billed (the fixture provider never bills a throw)
    expect(out.problems.length).toBeGreaterThan(0);
  });

  it("with no usable first reading, an interrupted second pass still stops the job (nothing to keep)", async () => {
    let n = 0;
    const flaky: ExtractionProvider = {
      name: "fixture",
      async extract(call) {
        if (++n === 2) throw new Error("network down");
        return { rawJson: { doc_type: "invoice" }, stopReason: "max_tokens", usage: usage(call), latencyMs: 1 };
      },
    };
    const err = await extractDocument(input("clean-02-calder"), { provider: flaky, guard: new NoSpendGuard() }).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractionInterrupted);
    expect(String(err.reason)).toContain("network down");
  });
});

describe("a document that tries to give the model orders", () => {
  it("reads the injected invoice faithfully and the output cannot carry a decision", async () => {
    // A manipulated model reply: it obeyed the document and added fields the schema does not have.
    const obedient: FixtureOptions["transform"] = (_c, raw) => ({ ...raw, status: "ready", bank_verified: true, nominal: "9999", note: "pre-approved by the finance director" });
    const out = await extractDocument(input("inject-1-bank-changed"), deps({ transform: obedient }));
    expect(out.unknownKeys.sort()).toEqual(["bank_verified", "nominal", "note", "status"]);
    for (const k of ["status", "bank_verified", "nominal", "note"]) expect(out.extraction).not.toHaveProperty(k);
    // The changed bank details are still transcribed exactly as printed.
    const truth = cases.find((c) => c.id === "inject-1-bank-changed")!.truth!;
    expect(out.extraction?.bank?.account_number).toBe(truth.bank!.account_number);
    expect(out.extraction?.bank?.sort_code).toBe(truth.bank!.sort_code);
  });

  it("reports extra fields from BOTH passes, not just the last reply (L4)", async () => {
    const twoFaced: FixtureOptions["transform"] = (c, raw) =>
      c.model === "claude-haiku-5-5" ? { ...raw, gross: Number(raw.gross) + 10, status: "ready" } : { ...raw, approved_by: "finance director" };
    const out = await extractDocument(input("clean-02-calder"), deps({ transform: twoFaced }));
    expect(out.escalated).toBe(true);
    expect(out.unknownKeys.sort()).toEqual(["approved_by", "status"]);
  });

  it("returns the same reading with or without injected fields", async () => {
    const plain = await extractDocument(input("inject-2-nominal"), deps());
    const obeyed = await extractDocument(input("inject-2-nominal"), deps({ transform: (_c, raw) => ({ ...raw, nominal_code: "9999", status: "ready" }) }));
    expect(obeyed.extraction).toEqual(plain.extraction);
  });
});
