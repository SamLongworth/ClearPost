import { canWrite } from "@/lib/auth/roles";
import type { Metadata } from "next";
import { FigureStrip } from "@/components/ui/FigureStrip";
import { formatMoney, formatMonthLong, londonWeekStart, periodRange, recentMonths, shortName } from "@/lib/format";
import { selectInChunks } from "@/lib/supabase/inChunks";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { InboundAlerts, type InboundAlert } from "@/modules/ap/components/InboundAlerts";
import { ReviewQueue } from "@/modules/ap/components/ReviewQueue";
import { parseChecks, type QueueRow } from "@/modules/ap/queue";
import { normaliseQuery, searchInvoices } from "@/modules/ap/search";
import { DUPLICATE_CHECKS } from "@/modules/ap/pipeline/decide";
import { departmentLabel } from "@/modules/approvals/labels";
import { OPEN_STATUSES, type InvoiceStatus } from "@/modules/ap/status";

export const metadata: Metadata = { title: "Review queue" };

const COLUMNS =
  "id, supplier_name_raw, invoice_number, received_at, due_date, net, vat, gross, nominal_suggested, checks, confidence, status, approver_id, posted_at, error, held_at, assigned_approver_id";

type InvoiceRecord = {
  id: string;
  supplier_name_raw: string | null;
  invoice_number: string | null;
  received_at: string;
  due_date: string | null;
  net: string | number | null;
  vat: string | number | null;
  gross: string | number | null;
  nominal_suggested: string | null;
  checks: unknown;
  confidence: number | null;
  status: InvoiceStatus;
  approver_id: string | null;
  posted_at: string | null;
  error: string | null;
  held_at: string | null;
  assigned_approver_id: string | null;
};

/** What to show in the supplier column before a supplier has been read from the document. */
function unnamedLabel(r: InvoiceRecord, checkLabel: string | null): string {
  if (r.status === "received" || r.status === "extracting") return "Reading document";
  if (checkLabel === DUPLICATE_CHECKS.label) return "Duplicate file, not read";
  if (r.error) return "File not read";
  return "Unknown supplier";
}

export default async function ReviewQueuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireModule("ap");
  const supabase = await createClient();
  const params = await searchParams;
  const defaultPeriod = recentMonths(1)[0].value;
  const range = periodRange(typeof params.period === "string" ? params.period : defaultPeriod) ?? periodRange(defaultPeriod)!;
  // A search (?q=) looks through every invoice, of any status and date, by supplier name or invoice number.
  const query = normaliseQuery(params.q);
  const found = query ? await searchInvoices<InvoiceRecord>(supabase, ctx.tenant.id, query, COLUMNS) : null;

  // The number strip: real counts for right now (not the period), through the user's session. The four never
  // overlap: an invoice on hold counts only as on hold. Each also brings its gross amounts for the money line.
  const figure = () => supabase.from("invoices").select("gross", { count: "exact" }).eq("tenant_id", ctx.tenant.id).limit(2000);
  const AWAITING = ["needs_review", "ready", "flagged"];
  const [waiting, flagged, onHold, postedWeek] = await Promise.all([
    figure().in("status", ["needs_review", "ready"]).is("held_at", null),
    figure().eq("status", "flagged").is("held_at", null),
    figure().in("status", AWAITING).not("held_at", "is", null),
    figure().eq("status", "posted").gte("posted_at", londonWeekStart().toISOString()),
  ]);

  const [open, posted, receivedInPeriod, names, alerts] = await Promise.all([
    supabase.from("invoices").select(COLUMNS).eq("tenant_id", ctx.tenant.id).in("status", OPEN_STATUSES).order("received_at", { ascending: false }).limit(500),
    supabase
      .from("invoices")
      .select(COLUMNS)
      .eq("tenant_id", ctx.tenant.id)
      .eq("status", "posted")
      .gte("posted_at", range.start.toISOString())
      .lt("posted_at", range.end.toISOString())
      .order("received_at", { ascending: false })
      .limit(1000),
    supabase
      .from("invoices")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenant.id)
      .gte("received_at", range.start.toISOString())
      .lt("received_at", range.end.toISOString()),
    supabase.rpc("tenant_member_names", { p_tenant: ctx.tenant.id }),
    // Emailed invoices that could not be fully read, until someone acknowledges them.
    supabase
      .from("inbound_messages")
      .select("id, received_at, from_address, status, reason")
      .eq("tenant_id", ctx.tenant.id)
      .in("status", ["too_large", "too_many_attachments", "rate_limited", "error"])
      .is("alert_acknowledged_at", null)
      .order("received_at", { ascending: false })
      .limit(20),
  ]);

  const nameById = new Map(((names.data ?? []) as { user_id: string; full_name: string }[]).map((n) => [n.user_id, shortName(n.full_name)]));
  const toRow = (r: InvoiceRecord): QueueRow => {
    const parsed = parseChecks(r.checks);
    // A file that could not be read has no checks, so show why in the checks column instead.
    const checks = parsed.results.length === 0 && r.error ? { results: ["warn" as const], label: r.error } : parsed;
    return {
      id: r.id,
      supplier: r.supplier_name_raw ?? unnamedLabel(r, checks.label),
      ref: r.invoice_number ?? "",
      receivedAt: r.received_at,
      dueDate: r.due_date,
      net: Number(r.net ?? 0),
      vat: Number(r.vat ?? 0),
      gross: Number(r.gross ?? 0),
      nominal: r.nominal_suggested,
      checks: checks.results,
      // An invoice on hold says so first; the checks are unchanged.
      checkLabel: r.held_at ? `On hold${checks.label ? `: ${checks.label}` : ""}` : checks.label,
      confidence: r.confidence,
      // The approver once approved; before that, who it is assigned to.
      approver: r.approver_id
        ? (nameById.get(r.approver_id) ?? null)
        : r.assigned_approver_id
          ? `${nameById.get(r.assigned_approver_id) ?? "Someone"} (assigned)`
          : null,
      status: r.status,
      postedAt: r.posted_at,
    };
  };
  // Without a search: the open queue and the period's posted invoices. With one: every match.
  const rows = found ? found.rows.map(toRow) : [...((open.data ?? []) as InvoiceRecord[]), ...((posted.data ?? []) as InvoiceRecord[])].map(toRow);

  // Department approval labels: the latest request per invoice (departments are labels only).
  const listed = rows.map((r) => r.id);
  if (listed.length) {
    // In batches: one request with every listed id is too long once a tenant has a few hundred invoices.
    const [reqs, { data: depts }] = await Promise.all([
      selectInChunks<{ invoice_id: string; state: string; department_id: string; created_at: string }>(listed, "approval requests", (batch) =>
        supabase.from("approval_requests").select("invoice_id, state, department_id, created_at").eq("tenant_id", ctx.tenant.id).in("invoice_id", batch),
      ),
      supabase.from("departments").select("id, name").eq("tenant_id", ctx.tenant.id),
    ]);
    reqs.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)); // newest first
    const deptName = new Map((depts ?? []).map((d) => [d.id as string, d.name as string]));
    const latest = new Map<string, { state: string; department_id: string }>();
    for (const r of reqs) if (!latest.has(r.invoice_id)) latest.set(r.invoice_id, r);
    for (const row of rows) {
      const r = latest.get(row.id);
      row.department = r ? departmentLabel(r.state, deptName.get(r.department_id)) : null;
    }
  }

  // The money line under a count, only when every row was read (otherwise a partial sum would mislead).
  const total = (r: { data: { gross: number | string | null }[] | null; count: number | null }) =>
    r.data && r.count !== null && r.data.length === r.count && r.count > 0 ? formatMoney(r.data.reduce((sum, x) => sum + Number(x.gross ?? 0), 0)) : undefined;
  const count = (r: { count: number | null }) => r.count ?? 0;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-col gap-5 px-4 py-6 sm:px-8">
      <InboundAlerts alerts={(alerts.data ?? []) as InboundAlert[]} canAcknowledge={canWrite(ctx.role)} />
      <ReviewQueue
        canUpload={canWrite(ctx.role)}
        rows={rows}
        query={query}
        subtitle={
          found
            ? `${plural(found.rows.length, "invoice")} matching "${query}", across all dates and statuses${found.truncated ? " (the latest 500 shown)" : ""}. Amounts in GBP.`
            : `${plural(receivedInPeriod.count ?? 0, "invoice")} received in ${formatMonthLong(range.year, range.month)}. Amounts in GBP.`
        }
        kpis={
          <FigureStrip
            label="Invoices now"
            items={[
              { label: "Waiting for approval", value: count(waiting), note: total(waiting) },
              { label: "Flagged", value: count(flagged), note: total(flagged), tone: count(flagged) > 0 ? "flagged" : undefined },
              { label: "On hold", value: count(onHold), note: total(onHold) },
              { label: "Posted this week", value: count(postedWeek), note: total(postedWeek) },
            ]}
          />
        }
      />
    </div>
  );
}
