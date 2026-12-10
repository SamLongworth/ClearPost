// Stage F: which operator alerts the service's state calls for, and the morning summary. Pure; synthetic.
import { describe, expect, it } from "vitest";
import { workerStaleMinutes } from "@/lib/ops/heartbeat";
import { dailySummary, decideAlerts, type OpsState } from "@/modules/ops/alerts";

const quiet = (over: Partial<OpsState> = {}): OpsState => ({
  now: new Date("2026-12-10T09:00:00Z"),
  deadJobs: { count: 0, latestAt: null, byType: {} },
  reauth: [],
  spend: { globalUsd: 1, globalCapUsd: 20, tenantCapUsd: 5, tenants: [{ tenant: "Hartley Webb Ltd", usd: 1 }] },
  emailsFailed: { count: 0, latestAt: null },
  queue: { waiting: 0, oldestDueAt: null },
  day: { received: 12, posted: 9, postingFailed: 0, emailsIn: 7, emailsDropped: 1, organisations: 3 },
  ...over,
});

describe("operator alerts", () => {
  it("a quiet service raises nothing", () => {
    expect(decideAlerts(quiet(), 30)).toEqual([]);
  });
  it("stopped jobs: one alert per new occurrence, with the job types", () => {
    const [a] = decideAlerts(quiet({ deadJobs: { count: 2, latestAt: "2026-12-10T08:41:12Z", byType: { "invoice.post": 1, "xero.sync": 1 } } }), 30);
    expect(a).toMatchObject({ kind: "dead_jobs", key: "dead_jobs:2026-12-10T08:41", subject: "Clearpost: 2 background jobs stopped" });
    expect(a.text).toContain("invoice.post: 1, xero.sync: 1");
  });
  it("Xero reconnection, named organisations, once a day for the same set", () => {
    const [a] = decideAlerts(quiet({ reauth: [{ tenant: "Other Co Ltd", connectionId: "c2" }, { tenant: "Hartley Webb Ltd", connectionId: "c1" }] }), 30);
    expect(a.key).toBe("xero_reauth:2026-12-10:c1,c2");
    expect(a.text).toContain("Other Co Ltd, Hartley Webb Ltd");
  });
  it("AI spend at 80% of the overall or an organisation's limit", () => {
    expect(decideAlerts(quiet({ spend: { globalUsd: 15.9, globalCapUsd: 20, tenantCapUsd: 5, tenants: [] } }), 30)).toEqual([]);
    const [g] = decideAlerts(quiet({ spend: { globalUsd: 16, globalCapUsd: 20, tenantCapUsd: 5, tenants: [{ tenant: "Hartley Webb Ltd", usd: 4.2 }] } }), 30);
    expect(g.text).toContain("overall $16.00 of $20.00; Hartley Webb Ltd $4.20 of $5.00");
  });
  it("failed emails, and work waiting longer than the schedule allows", () => {
    const alerts = decideAlerts(quiet({ emailsFailed: { count: 1, latestAt: "2026-12-10T08:00:00Z" }, queue: { waiting: 4, oldestDueAt: "2026-12-10T08:00:00Z" } }), 30);
    expect(alerts.map((a) => a.kind)).toEqual(["emails_failed", "queue_stuck"]);
    expect(decideAlerts(quiet({ queue: { waiting: 4, oldestDueAt: "2026-12-10T08:45:00Z" } }), 30)).toEqual([]);
  });
  it("never carries invoice contents: counts and organisation names only", () => {
    const text = JSON.stringify(decideAlerts(quiet({ deadJobs: { count: 1, latestAt: "2026-12-10T08:00:00Z", byType: { "invoice.post": 1 } } }), 30));
    expect(text).not.toMatch(/£|sort code|account ending/i);
  });
});

describe("the morning summary", () => {
  it("once a London day, from 07:00, with the day's counts", () => {
    const s = dailySummary(quiet());
    expect(s?.key).toBe("daily_summary:2026-12-10");
    expect(s?.text).toContain("Invoices received: 12; posted to Xero: 9; posting failed: 0");
    expect(s?.text).toContain("across 3 organisations");
    expect(dailySummary(quiet({ now: new Date("2026-12-10T06:30:00Z") }))).toBeNull(); // 06:30 London in winter
  });
});

describe("the worker heartbeat", () => {
  it("expects a run every 30 minutes in production, daily elsewhere, or as configured", () => {
    expect(workerStaleMinutes({ CLEARPOST_ENV: "production" })).toBe(30);
    expect(workerStaleMinutes({ CLEARPOST_ENV: "staging" })).toBe(26 * 60);
    expect(workerStaleMinutes({ WORKER_STALE_MINUTES: "45" })).toBe(45);
  });
});
