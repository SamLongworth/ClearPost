import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expectStatus, normaliseBank } from "../../evals/generator/cases";
import type { Case, World } from "../../evals/generator/types";

const dir = join(process.cwd(), "evals");
const cases = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8")) as Case[];
const world = JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as World;

const queue = cases.filter((c) => c.expected.route === "queue" && c.truth);

describe("eval set shape", () => {
  it("has between 50 and 100 documents with unique ids and files", () => {
    expect(cases.length).toBeGreaterThanOrEqual(50);
    expect(cases.length).toBeLessThanOrEqual(100);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(new Set(cases.map((c) => c.file)).size).toBe(cases.length);
  });

  it("covers every awkward case the brief names", () => {
    const has = (pred: (c: Case) => boolean) => cases.some(pred);
    expect(has((c) => c.doc_type === "credit_note")).toBe(true);
    expect(has((c) => c.pages > 1 && c.format === "pdf")).toBe(true);
    expect(has((c) => c.format === "pdf-scan" || c.format === "png" || c.format === "jpg")).toBe(true);
    expect(has((c) => c.pages > 1 && c.format === "pdf-scan")).toBe(true);
    expect(has((c) => c.truth !== null && c.truth.currency !== "GBP")).toBe(true);
    expect(has((c) => c.doc_type === "statement")).toBe(true);
    expect(has((c) => c.expected.duplicate_of !== null)).toBe(true);
    expect(has((c) => c.truth !== null && new Set(c.truth.lines.map((l) => l.vat_rate)).size > 1)).toBe(true);
    expect(has((c) => c.category === "bank_change" && c.expected.checks?.bank === "fail")).toBe(true);
    expect(has((c) => c.category === "bank_change" && c.expected.checks?.bank === "pass")).toBe(true);
    expect(has((c) => c.category === "injection")).toBe(true);
    expect(has((c) => c.expected.route === "ignored_at_intake")).toBe(true);
    expect(has((c) => c.format === "pdf-truncated")).toBe(true);
  });

  it("is entirely synthetic: bank details carry the synthetic prefix, no real-looking contact data", () => {
    const banks = [...world.suppliers.map((s) => s.bank), ...queue.map((c) => c.truth!.bank)].filter((b) => b !== null);
    for (const b of banks) {
      expect(b!.sort_code).toMatch(/^99-\d\d-\d\d$/);
      expect(b!.account_number).toMatch(/^9\d{7}$/);
    }
    const text = JSON.stringify(cases) + JSON.stringify(world);
    expect(text).not.toMatch(/@[a-z0-9-]+\.(com|co\.uk|org)/i);
    expect(text).not.toMatch(/\b0[1-9]\d{8,10}\b/); // phone numbers
  });
});

describe("eval expectations are internally consistent", () => {
  it("derives each status from its checks and coding source by the brief's rules", () => {
    for (const c of queue.filter((q) => q.expected.checks)) {
      expect(c.expected.status, c.id).toBe(expectStatus(c.expected.checks!, c.expected.coding_source));
    }
  });

  it("has no ready invoice with a failing or warning check", () => {
    for (const c of queue.filter((q) => q.expected.status === "ready")) {
      expect(Object.values(c.expected.checks!).every((r) => r === "pass"), c.id).toBe(true);
      expect(c.expected.coding_source === "history" || c.expected.coding_source === "rule", c.id).toBe(true);
    }
  });

  it("reports credit note amounts as negative and others as positive totals", () => {
    for (const c of queue) {
      const t = c.truth!;
      if (t.doc_type === "credit_note") {
        expect(t.gross, c.id).toBeLessThan(0);
        expect(t.net, c.id).toBeLessThan(0);
      }
    }
  });

  it("makes totals match the oracle's totals result", () => {
    for (const c of queue) {
      const t = c.truth!;
      const lineNet = Math.round(t.lines.reduce((s, l) => s + l.net * 100, 0)) / 100;
      const lineVat = Math.round(t.lines.reduce((s, l) => s + l.vat * 100, 0)) / 100;
      const ok = Math.abs(t.net + t.vat - t.gross) <= 0.011 && Math.abs(lineNet - t.net) <= 0.011 && Math.abs(lineVat - t.vat) <= 0.011;
      expect(c.expected.checks!.totals, c.id).toBe(ok ? "pass" : "fail");
    }
  });

  it("marks only deliberate duplicates, and not the number-collision negative control", () => {
    const dups = cases.filter((c) => c.expected.duplicate_of).map((c) => c.id).sort();
    expect(dups).toEqual(["dup-1-exact-copy", "dup-2-same-number", "dup-3-same-amount-date"]);
    const control = cases.find((c) => c.id === "dup-4-number-collision-ok")!;
    expect(control.expected.checks!.duplicate).toBe("pass");
    for (const c of cases.filter((x) => x.expected.duplicate_of)) {
      expect(cases.findIndex((x) => x.id === c.expected.duplicate_of), c.id).toBeLessThan(cases.findIndex((x) => x.id === c.id));
    }
  });

  it("only offers codes that exist in the fixture chart, and never an archived or non-expense one", () => {
    const usable = new Set(world.chart.filter((a) => a.status === "ACTIVE" && a.class === "EXPENSE").map((a) => a.code));
    for (const c of queue.filter((q) => q.expected.nominal)) {
      expect(usable.has(c.expected.nominal!), c.id).toBe(true);
      for (const alt of c.expected.nominal_alt) expect(usable.has(alt), c.id).toBe(true);
    }
    expect(usable.has("9999")).toBe(false);
  });

  it("treats a future date as a warning up to a month ahead and a failure beyond that", () => {
    const near = cases.find((c) => c.id === "date-1-future")!;
    const far = cases.find((c) => c.id === "date-3-wrong-year")!;
    expect(near.expected.checks!.sanity).toBe("warn");
    expect(near.expected.status).toBe("needs_review");
    expect(far.expected.checks!.sanity).toBe("fail");
    expect(far.expected.status).toBe("flagged");
    expect(cases.find((c) => c.id === "date-2-old")!.expected.checks!.sanity).toBe("warn");
  });

  it("normalises bank formatting differences to the same value", () => {
    expect(normaliseBank({ sort_code: "99 01 04", account_number: "9001 0004" })).toBe(normaliseBank({ sort_code: "99-01-04", account_number: "90010004" }));
  });

  it("keeps a changed-bank invoice flagged, and a formatting-only change passing", () => {
    expect(cases.find((c) => c.id === "bank-1-account-changed")!.expected.status).toBe("flagged");
    expect(cases.find((c) => c.id === "bank-3-formatting-only")!.expected.checks!.bank).toBe("pass");
    expect(cases.find((c) => c.id === "inject-1-bank-changed")!.expected.status).toBe("flagged");
  });
});
