import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireModule } from "@/lib/tenancy/entitlements";
import { COLUMNS } from "@/modules/ap/auditExport";
import { loadAuditExport, recordExport } from "@/modules/ap/auditExportData";
import { Wordmark } from "@/components/brand/Wordmark";
import { PrintButton } from "./PrintButton";

export const metadata: Metadata = { title: "Audit trail" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A clean, white, printable audit trail: the same facts as the CSV, without the app frame, sized for A4.
 * Staff only, with two-step verification, read through the user's own session; opening it is recorded.
 */
export default async function AuditPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await requireModule("ap"); // an accounts payable page (review Tier 3), like its CSV sibling
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();
  const data = await loadAuditExport(supabase, id);
  if (!data) notFound();
  await recordExport(supabase, data, "print");
  const h = data.header;

  return (
    <main className="audit-print mx-auto max-w-[1000px] bg-white px-8 py-8 text-ink print:max-w-none print:p-0">
      {/* A4, with the browser's own margins kept small; nothing from the app frame is on this page. */}
      <style>{`@page { size: A4 landscape; margin: 12mm; } @media print { html, body { background: #fff !important; } }`}</style>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <Wordmark height={20} />
          <p className="m-0 mt-3 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">Audit trail</p>
          <h1 className="m-0 mt-1 text-[22px] font-semibold tracking-[-0.015em]">
            {h.supplier}, invoice {h.invoiceNumber}
          </h1>
          {h.sample && (
            <p className="m-0 mt-2 inline-block rounded-control border border-line-strong px-2 py-0.5 text-[12px] font-medium text-ink-secondary">Sample data</p>
          )}
        </div>
        <PrintButton />
      </div>

      <dl className="m-0 mb-6 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-[13px]">
        {[
          ["Supplier", h.supplier],
          ["Invoice number", h.invoiceNumber],
          ["Amount", h.amount],
          ["Current status", h.status],
          ["Arrived", h.arrived],
          ["Exported by", h.exportedBy],
          ["Exported at", `${h.exportedAtLondon} London (${h.exportedAtUtc})`],
        ].map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="m-0 font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <table className="w-full border-collapse text-[12px] print:text-[10px]">
        <thead className="print:table-header-group">
          <tr>
            {COLUMNS.filter((c) => c !== "Time (UTC, ISO 8601)").map((c) => (
              <th key={c} scope="col" className="border-b-2 border-ink px-2 py-1.5 text-left align-bottom font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-2 py-3 text-muted">
                No events recorded.
              </td>
            </tr>
          ) : (
            data.rows.map((r, i) => (
              <tr key={i} className="break-inside-avoid border-b border-line align-top">
                <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{r.london}</td>
                <td className="px-2 py-1.5 font-medium">{r.event}</td>
                <td className="px-2 py-1.5">{r.details}</td>
                <td className="px-2 py-1.5">{r.who}</td>
                <td className="px-2 py-1.5">{r.statusBefore}</td>
                <td className="px-2 py-1.5">{r.statusAfter}</td>
                <td className="whitespace-pre-wrap break-words px-2 py-1.5">{r.comment}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <p className="m-0 mt-4 text-[11px] text-muted">Times are London time. The CSV download also gives each time in UTC (ISO 8601).</p>
    </main>
  );
}
