import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PersistenceError } from "@/lib/jobs/errors";

/*
  Basic metrics for one tenant and one period [start, end) (Week 4 stage A4; admins only).

    - Received: invoices that arrived in the period (received_at).
    - Posted: invoices posted to Xero in the period (invoice.posted_to_xero events).
    - Auto-ready rate: of invoices whose FIRST check ran in the period, the share that came out "ready"
      (no person needed before approval). Re-runs after a person's change are not counted.
    - Failures: invoices whose posting failed, or whose reading (extraction) failed, in the period; and
      background jobs that stopped after their last attempt in the period.
    - AI cost: the total of recorded AI calls in the period, and per invoice that had any AI call.

  computeMetrics is pure (tested in tests/unit/metrics.test.ts); loadMetrics reads the rows. Reads use the
  service role, always filtered to the tenant, and only after the page's admin check (jobs are not readable
  by users).
*/

export type MetricsInput = {
  start: Date;
  end: Date;
  received: number;
  /** invoice.checked events for invoices checked in the period, with every earlier check of those invoices. */
  checks: { invoice_id: string; created_at: string; status: string | null }[];
  events: { invoice_id: string | null; event_type: string; created_at: string }[];
  deadJobs: number;
  aiCalls: { invoice_id: string | null; cost_pence: number | string }[];
};

export type Metrics = {
  received: number;
  posted: number;
  firstChecked: number;
  autoReady: number;
  /** 0..1, or null when nothing was checked for the first time in the period. */
  autoReadyRate: number | null;
  postingFailed: number;
  extractionFailed: number;
  deadJobs: number;
  aiCostPence: number;
  aiInvoices: number;
  /** null when no invoice had an AI call in the period. */
  aiCostPerInvoicePence: number | null;
};

const within = (iso: string, start: Date, end: Date) => {
  const t = new Date(iso).getTime();
  return t >= start.getTime() && t < end.getTime();
};

export function computeMetrics(input: MetricsInput): Metrics {
  const { start, end } = input;

  // The first check of each invoice, counted only if that first check falls in the period.
  const first = new Map<string, { at: number; status: string | null }>();
  for (const c of input.checks) {
    const at = new Date(c.created_at).getTime();
    const prev = first.get(c.invoice_id);
    if (!prev || at < prev.at) first.set(c.invoice_id, { at, status: c.status });
  }
  let firstChecked = 0;
  let autoReady = 0;
  for (const f of first.values()) {
    if (f.at < start.getTime() || f.at >= end.getTime()) continue;
    firstChecked++;
    if (f.status === "ready") autoReady++;
  }

  const distinct = (type: string) =>
    new Set(input.events.filter((e) => e.event_type === type && e.invoice_id && within(e.created_at, start, end)).map((e) => e.invoice_id)).size;

  let aiCostPence = 0;
  const aiInvoices = new Set<string>();
  for (const a of input.aiCalls) {
    aiCostPence += Number(a.cost_pence) || 0;
    if (a.invoice_id) aiInvoices.add(a.invoice_id);
  }

  return {
    received: input.received,
    posted: distinct("invoice.posted_to_xero"),
    firstChecked,
    autoReady,
    autoReadyRate: firstChecked ? autoReady / firstChecked : null,
    postingFailed: distinct("invoice.posting_failed"),
    extractionFailed: distinct("invoice.extraction_failed"),
    deadJobs: input.deadJobs,
    aiCostPence: Math.round(aiCostPence * 10_000) / 10_000,
    aiInvoices: aiInvoices.size,
    aiCostPerInvoicePence: aiInvoices.size ? aiCostPence / aiInvoices.size : null,
  };
}

const LIMIT = 20_000;

export async function loadMetrics(service: SupabaseClient, tenantId: string, start: Date, end: Date): Promise<Metrics> {
  const from = start.toISOString();
  const to = end.toISOString();
  const [received, checkedInPeriod, events, dead, ai] = await Promise.all([
    service.from("invoices").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).gte("received_at", from).lt("received_at", to),
    service.from("invoice_events").select("invoice_id").eq("tenant_id", tenantId).eq("event_type", "invoice.checked").gte("created_at", from).lt("created_at", to).limit(LIMIT),
    service
      .from("invoice_events")
      .select("invoice_id, event_type, created_at")
      .eq("tenant_id", tenantId)
      .in("event_type", ["invoice.posted_to_xero", "invoice.posting_failed", "invoice.extraction_failed"])
      .gte("created_at", from)
      .lt("created_at", to)
      .limit(LIMIT),
    service.from("jobs").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "dead").gte("finished_at", from).lt("finished_at", to),
    service.from("ai_calls").select("invoice_id, cost_pence").eq("tenant_id", tenantId).gte("created_at", from).lt("created_at", to).limit(LIMIT),
  ]);
  for (const [r, what] of [[received, "invoices"], [checkedInPeriod, "checks"], [events, "events"], [dead, "jobs"], [ai, "AI calls"]] as const) {
    if (r.error) throw new PersistenceError(what, r.error.code, "load");
  }

  // Every check (before the end of the period) of the invoices checked in it, to find each one's first.
  const ids = [...new Set((checkedInPeriod.data ?? []).map((c) => c.invoice_id as string).filter(Boolean))];
  const checks: MetricsInput["checks"] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await service
      .from("invoice_events")
      .select("invoice_id, created_at, detail->>status")
      .eq("tenant_id", tenantId)
      .eq("event_type", "invoice.checked")
      .in("invoice_id", ids.slice(i, i + 200))
      .lt("created_at", to)
      .limit(LIMIT);
    if (error) throw new PersistenceError("checks", error.code, "load");
    for (const row of (data ?? []) as unknown as { invoice_id: string; created_at: string; status: string | null }[]) checks.push(row);
  }

  return computeMetrics({
    start,
    end,
    received: received.count ?? 0,
    checks,
    events: (events.data ?? []) as MetricsInput["events"],
    deadJobs: dead.count ?? 0,
    aiCalls: (ai.data ?? []) as MetricsInput["aiCalls"],
  });
}
