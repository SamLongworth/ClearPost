import { describe, expect, it } from "vitest";
import { approvalState, auditLine, detailChecks, extractedFields, queuePosition } from "../../modules/ap/detail";

const checks = {
  results: [
    { check: "duplicate", result: "pass", reason: "No earlier invoice." },
    { check: "bank", result: "fail", reason: "The bank details differ." },
    { check: "sanity", result: "na", reason: "" },
    { check: "totals", result: "bogus" },
    { nope: true },
  ],
  label: "Bank details differ",
};

describe("invoice detail view model", () => {
  it("shows stored checks with plain-English titles and ignores anything malformed", () => {
    const d = detailChecks(checks);
    expect(d.label).toBe("Bank details differ");
    expect(d.checks.map((c) => [c.title, c.resultLabel])).toEqual([
      ["Duplicate invoice", "Passed"],
      ["Bank details match supplier record", "Failed"],
      ["Date, VAT rate and currency", "Not applicable"],
    ]);
    expect(detailChecks(null)).toEqual({ checks: [], label: null });
  });

  it("lists the extracted fields with per-field confidence, and shows currency only when it is not GBP", () => {
    const inv = { status: "ready" as const, supplier_name_raw: "Brightwell Packaging Ltd", invoice_number: "BP-1", invoice_date: "2026-11-28", due_date: null, currency: "GBP", net: "100", vat: 20, gross: 120, extraction: { confidence: { supplier_name: 99, gross: 97 } } };
    const f = extractedFields(inv, "Sort code 99-01-01, account ending 0001");
    expect(f.map((x) => x.label)).toEqual(["Supplier", "Invoice number", "Invoice date", "Due date", "Net", "VAT", "Gross", "Bank details"]);
    expect(f[0]).toEqual({ label: "Supplier", value: "Brightwell Packaging Ltd", conf: 99 });
    expect(f.find((x) => x.label === "Due date")!.value).toBe("Not shown");
    expect(f.find((x) => x.label === "Net")!.value).toBe("100.00");
    expect(f.find((x) => x.label === "Bank details")!.value).toContain("ending 0001");
    expect(extractedFields({ ...inv, currency: null }, null).find((x) => x.label === "Currency")!.value).toBe("Not shown");
    expect(extractedFields({ ...inv, currency: "EUR" }, null).find((x) => x.label === "Bank details")!.value).toBe("None printed");
  });

  it("blocks the primary action with a one-line reason when a check has failed", () => {
    const failed = detailChecks(checks).checks;
    expect(approvalState("flagged", failed)).toEqual({ blocked: true, explanation: "Approval is blocked until this is resolved: bank details match supplier record." });
    expect(approvalState("ready", []).blocked).toBe(false); // who may approve is then decided by the database (why_cannot_approve)
    expect(approvalState("failed", []).explanation).toMatch(/posting to Xero failed/);
    expect(approvalState("extracting", []).explanation).toBe("The document is still being read.");
  });

  it("uses our own summaries in the audit trail, never invoice contents", () => {
    expect(auditLine({ created_at: "", event_type: "invoice.checked", actor_type: "system", detail: { summary: "Checks passed: 5 of 5 passed." } })).toBe("Checks passed: 5 of 5 passed.");
    expect(auditLine({ created_at: "", event_type: "invoice.extracted", actor_type: "system", detail: null })).toBe("Fields read from the document");
  });

  it("finds the previous and next invoice in queue order", () => {
    expect(queuePosition(["a", "b", "c"], "b")).toEqual({ index: 2, total: 3, prev: "a", next: "c" });
    expect(queuePosition(["a", "b", "c"], "a")).toMatchObject({ prev: null, next: "b" });
    expect(queuePosition(["a"], "z")).toEqual({ index: 0, total: 1, prev: null, next: null });
  });
});
