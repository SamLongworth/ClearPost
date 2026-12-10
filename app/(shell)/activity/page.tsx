import type { Metadata } from "next";
import Link from "next/link";
import { formatDateTime, shortName } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getShellContext } from "@/lib/tenancy/context";
import { activityLine, ACTIVITY_FILTERS, type ActivityFilter } from "@/modules/ap/activity";

export const metadata: Metadata = { title: "Activity log" };

const PAGE = 50;

type EventRow = { id: number; created_at: string; event_type: string; actor_type: string; actor_id: string | null; invoice_id: string | null; detail: { summary?: unknown } | null };

/**
 * The organisation's whole audit trail, newest first: invoices, email intake, Xero and settings. Read through the
 * signed-in person's session (row-level security: staff of this organisation, with two-step verification). The
 * trail is append-only; this page only reads it. Pages of 50, by event id, so new events never shift a page.
 */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await getShellContext();
  const params = await searchParams;
  const filter = (ACTIVITY_FILTERS.find((f) => f.value === params.type)?.value ?? "all") as ActivityFilter;
  const before = typeof params.before === "string" && /^\d{1,18}$/.test(params.before) ? Number(params.before) : null;
  const supabase = await createClient();

  let q = supabase.from("invoice_events").select("id, created_at, event_type, actor_type, actor_id, invoice_id, detail").eq("tenant_id", ctx.tenant.id);
  const prefix = ACTIVITY_FILTERS.find((f) => f.value === filter)?.prefix;
  if (prefix) q = q.like("event_type", `${prefix}%`);
  if (before) q = q.lt("id", before);
  const [{ data, error }, names] = await Promise.all([q.order("id", { ascending: false }).limit(PAGE + 1), supabase.rpc("tenant_member_names", { p_tenant: ctx.tenant.id })]);
  const rows = ((data ?? []) as EventRow[]).slice(0, PAGE);
  const more = (data ?? []).length > PAGE;

  // Which invoice each line is about: its supplier and number (only invoices this person may see).
  const ids = [...new Set(rows.map((r) => r.invoice_id).filter((v): v is string => !!v))];
  const { data: invoices } = ids.length ? await supabase.from("invoices").select("id, supplier_name_raw, invoice_number").in("id", ids) : { data: [] };
  const invoiceLabel = new Map(((invoices ?? []) as { id: string; supplier_name_raw: string | null; invoice_number: string | null }[]).map((i) => [i.id, [i.supplier_name_raw ?? "Unknown supplier", i.invoice_number].filter(Boolean).join(" · ")]));
  const nameById = new Map(((names.data ?? []) as { user_id: string; full_name: string }[]).map((n) => [n.user_id, shortName(n.full_name)]));
  const href = (over: { type?: string; before?: number | null }) => {
    const sp = new URLSearchParams();
    const t = over.type ?? filter;
    if (t !== "all") sp.set("type", t);
    if (over.before) sp.set("before", String(over.before));
    const s = sp.toString();
    return `/activity${s ? `?${s}` : ""}`;
  };

  return (
    <div className="flex flex-col gap-5 px-8 py-6">
      <div className="flex flex-col gap-1">
        <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">Activity log</h1>
        <p className="m-0 text-muted">Everything that has happened in {ctx.tenant.name}, newest first. This record cannot be changed or deleted, by anyone.</p>
      </div>

      <nav aria-label="Show" className="flex flex-wrap gap-2">
        {ACTIVITY_FILTERS.map((f) => (
          <Link
            key={f.value}
            href={href({ type: f.value, before: null })}
            aria-current={f.value === filter ? "page" : undefined}
            className={`rounded-control border px-3 py-1 text-[13px] no-underline hover:no-underline ${f.value === filter ? "border-accent bg-accent-tint font-medium text-accent" : "border-line-strong bg-surface text-ink hover:bg-surface-subtle"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      <section aria-label="Activity" className="rounded-panel border border-line bg-surface">
        {error ? (
          <p role="alert" className="m-0 px-4 py-3 text-flagged-fg">
            The activity could not be loaded. Refresh the page to try again.
          </p>
        ) : rows.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted">{before ? "No older activity." : "No activity yet."}</p>
        ) : (
          <ol className="m-0 list-none p-0">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 border-t border-divider px-4 py-2.5 first:border-t-0 sm:flex-row sm:items-baseline sm:gap-4">
                <span className="shrink-0 tabular-nums text-muted sm:w-40">{formatDateTime(r.created_at)}</span>
                <span className="min-w-0 flex-1">
                  <span className="break-words">{activityLine(r)}</span>
                  {r.invoice_id && invoiceLabel.has(r.invoice_id) && (
                    <>
                      {" "}
                      <Link href={`/review-queue/${r.invoice_id}`} className="text-[12px]">
                        {invoiceLabel.get(r.invoice_id)}
                      </Link>
                    </>
                  )}
                </span>
                <span className="shrink-0 text-[12px] text-muted sm:w-36 sm:text-right">{r.actor_type === "user" && r.actor_id ? (nameById.get(r.actor_id) ?? "A user") : "Clearpost"}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {(more || before) && (
        <nav aria-label="Pages" className="flex gap-3">
          {before && <Link href={href({ before: null })}>Newest</Link>}
          {more && <Link href={href({ before: rows[rows.length - 1].id })}>Older</Link>}
        </nav>
      )}
    </div>
  );
}
