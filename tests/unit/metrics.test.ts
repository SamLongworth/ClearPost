import { describe, expect, it } from "vitest";
import { computeMetrics, type MetricsInput } from "@/modules/ap/metrics";

const start = new Date("2026-12-01T00:00:00Z");
const end = new Date("2027-01-01T00:00:00Z");
const base: MetricsInput = { start, end, received: 0, checks: [], events: [], deadJobs: 0, aiCalls: [] };

describe("computeMetrics", () => {
  it("empty period: zeros, and no rates rather than 0%", () => {
    expect(computeMetrics(base)).toEqual({
      received: 0, posted: 0, firstChecked: 0, autoReady: 0, autoReadyRate: null,
      postingFailed: 0, extractionFailed: 0, deadJobs: 0, aiCostPence: 0, aiInvoices: 0, aiCostPerInvoicePence: null,
    });
  });

  it("auto-ready counts each invoice's FIRST check only, and only when it falls in the period", () => {
    const m = computeMetrics({
      ...base,
      checks: [
        { invoice_id: "a", created_at: "2026-12-02T09:00:00Z", status: "ready" }, // first check: ready
        { invoice_id: "b", created_at: "2026-12-03T09:00:00Z", status: "needs_review" }, // first: needs review...
        { invoice_id: "b", created_at: "2026-12-04T09:00:00Z", status: "ready" }, // ...a re-run after a fix does not count
        { invoice_id: "c", created_at: "2026-11-30T23:00:00Z", status: "flagged" }, // first check was last month
        { invoice_id: "c", created_at: "2026-12-05T09:00:00Z", status: "ready" },
        { invoice_id: "d", created_at: "2026-12-06T09:00:00Z", status: "flagged" },
      ],
    });
    expect(m).toMatchObject({ firstChecked: 3, autoReady: 1 });
    expect(m.autoReadyRate).toBeCloseTo(1 / 3);
  });

  it("posted and failures count distinct invoices in the period", () => {
    const m = computeMetrics({
      ...base,
      deadJobs: 2,
      events: [
        { invoice_id: "a", event_type: "invoice.posted_to_xero", created_at: "2026-12-02T10:00:00Z" },
        { invoice_id: "b", event_type: "invoice.posted_to_xero", created_at: "2026-12-31T23:59:59Z" },
        { invoice_id: "z", event_type: "invoice.posted_to_xero", created_at: "2027-01-01T00:00:00Z" }, // next period
        { invoice_id: "c", event_type: "invoice.posting_failed", created_at: "2026-12-02T10:00:00Z" },
        { invoice_id: "c", event_type: "invoice.posting_failed", created_at: "2026-12-02T11:00:00Z" }, // same invoice
        { invoice_id: "d", event_type: "invoice.extraction_failed", created_at: "2026-12-09T10:00:00Z" },
      ],
    });
    expect(m).toMatchObject({ posted: 2, postingFailed: 1, extractionFailed: 1, deadJobs: 2 });
  });

  it("AI cost: total, and per invoice that had any AI call", () => {
    const m = computeMetrics({
      ...base,
      aiCalls: [
        { invoice_id: "a", cost_pence: "1.2500" },
        { invoice_id: "a", cost_pence: "0.7500" },
        { invoice_id: "b", cost_pence: 3 },
        { invoice_id: null, cost_pence: "0.5" },
      ],
    });
    expect(m.aiCostPence).toBe(5.5);
    expect(m.aiInvoices).toBe(2);
    expect(m.aiCostPerInvoicePence).toBe(2.75);
  });
});
