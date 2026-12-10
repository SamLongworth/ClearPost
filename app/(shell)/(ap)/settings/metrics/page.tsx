import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KpiStrip } from "@/components/ui/KpiStrip";
import { formatMoney, formatMonthLong, londonToday, periodRange, recentMonths } from "@/lib/format";
import { selectInChunks } from "@/lib/supabase/inChunks";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireModule } from "@/lib/tenancy/entitlements";
import { loadMetrics } from "@/modules/ap/metrics";
import { computeKpis, type QueueRow } from "@/modules/ap/queue";

export const metadata: Metadata = { title: "Metrics" };

const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
const pounds = (pence: number | null) => (pence === null ? "–" : `£${(pence / 100).toFixed(pence < 100 ? 3 : 2)}`);

/**
 * Basic metrics for a calendar month (admins only): counts and totals, never suppliers or document content.
 * "Due in the next 7 days" and "Posted without edits" moved here from the review queue (2026-12-06), whose
 * strip now shows counts for right now.
 */
export default async function MetricsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireModule("ap");
  if (ctx.role !== "admin") notFound();
  const months = recentMonths(12);
  const requested = (await searchParams).month;
  const month = typeof requested === "string" && months.some((m) => m.value === requested) ? requested : months[0].value;
  const range = periodRange(month)!;
  const m = await loadMetrics(createServiceClient(), ctx.tenant.id, range.start, range.end);
  const failures = m.postingFailed + m.extractionFailed + m.deadJobs;

  // The two figures moved from the review queue, read through the admin's own session (row-level security).
  const supabase = await createClient();
  const [awaiting, posted] = await Promise.all([
    supabase.from("invoices").select("id, status, due_date, gross").eq("tenant_id", ctx.tenant.id).in("status", ["needs_review", "ready", "flagged"]).limit(2000),
    supabase.from("invoices").select("id, status, due_date, gross").eq("tenant_id", ctx.tenant.id).eq("status", "posted").gte("posted_at", range.start.toISOString()).lt("posted_at", range.end.toISOString()).limit(5000),
  ]);
  const asRows = (rows: { id: string; status: string; due_date: string | null; gross: number | string | null }[] | null) =>
    (rows ?? []).map((r) => ({ id: r.id, status: r.status, dueDate: r.due_date, gross: Number(r.gross ?? 0), net: 0, vat: 0 }) as unknown as QueueRow);
  const postedRows = asRows(posted.data);
  const edited = postedRows.length
    ? new Set(
        (
          await selectInChunks<{ invoice_id: string }>(postedRows.map((r) => r.id), "edits", (batch) =>
            supabase.from("invoice_events").select("invoice_id").eq("tenant_id", ctx.tenant.id).eq("event_type", "invoice.field_edited").in("invoice_id", batch),
          )
        ).map((e) => e.invoice_id),
      )
    : new Set<string>();
  const kpis = computeKpis(asRows(awaiting.data), postedRows, edited, londonToday());
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-5 px-8 py-6 max-sm:px-4">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Metrics</h1>
        <p className="m-0 text-muted">{formatMonthLong(range.year, range.month)}</p>
      </div>

      <nav aria-label="Month" className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
        {months.slice(0, 6).map((o) => (
          <Link key={o.value} href={`/settings/metrics?month=${o.value}`} aria-current={o.value === month ? "page" : undefined} className={o.value === month ? "font-semibold text-ink no-underline" : ""}>
            {o.label}
          </Link>
        ))}
      </nav>

      <KpiStrip
        items={[
          { label: "Invoices received", value: String(m.received), note: `${m.posted} posted to Xero` },
          { label: "Ready without review", value: pct(m.autoReadyRate), note: m.firstChecked ? `${m.autoReady} of ${m.firstChecked} on their first check` : "Nothing checked yet" },
          { label: "Failures", value: String(failures), note: failures ? "See below" : "None" },
          { label: "AI cost per invoice", value: pounds(m.aiCostPerInvoicePence), note: `${pounds(m.aiCostPence)} in total, ${m.aiInvoices} invoice${m.aiInvoices === 1 ? "" : "s"}` },
        ]}
      />

      <KpiStrip
        label="Due and accuracy"
        columns={2}
        items={[
          { label: "Due in the next 7 days", value: formatMoney(kpis.dueSoon.gross), note: `${plural(kpis.dueSoon.count, "invoice")} awaiting approval, as of today` },
          { label: "Posted without edits", value: kpis.postedWithoutEdits === null ? "No data" : `${kpis.postedWithoutEdits.toFixed(1)}%`, note: "Of this month's posted invoices. Target 95%" },
        ]}
      />

      <section aria-label="Failures" className="rounded-panel border border-line bg-surface">
        <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">Failures this month</h2>
        <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 px-4 py-3">
          <dt>Invoices that could not be posted to Xero</dt>
          <dd className="m-0 text-right tabular-nums">{m.postingFailed}</dd>
          <dt>Documents that could not be read</dt>
          <dd className="m-0 text-right tabular-nums">{m.extractionFailed}</dd>
          <dt>Background jobs that stopped after their last attempt</dt>
          <dd className="m-0 text-right tabular-nums">{m.deadJobs}</dd>
        </dl>
        {failures > 0 && (
          <p className="m-0 border-t border-divider px-4 py-3 text-[13px]">
            <Link href="/settings/errors">Open Errors</Link> to see what still needs someone.
          </p>
        )}
      </section>
      <p className="m-0 text-[12px] text-muted">
        “Ready without review” is the share of invoices whose first check passed, so they went straight to approval. AI cost is what Clearpost spent on reading and coding your invoices.
      </p>
    </div>
  );
}
