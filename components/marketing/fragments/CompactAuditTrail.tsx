import { buttonClasses } from "@/components/ui/Button";
import type { AuditEntry } from "@/modules/ap/components/detail/InvoiceDetail";

/**
 * The audit trail for a phone-width tile on the marketing page. It is NOT the app's own layout: the app's
 * AuditTrailPanel puts when, what and who in three columns, which overlap at a phone tile's width. This shows the
 * same sample entries stacked (when and who on one line, what under it), with the Download CSV and Print view
 * buttons above, built only from the app's own classes and button styles so it looks like the app.
 */
export function CompactAuditTrail({ invoiceId, entries }: { invoiceId: string; entries: AuditEntry[] }) {
  const csv = `/api/invoices/${invoiceId}/audit`;
  const print = `/print/invoices/${invoiceId}/audit`;
  return (
    <section aria-label="Audit trail" className="rounded-panel border border-line bg-surface p-4">
      <h2 className="m-0 text-[13px] font-semibold">Audit trail</h2>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <a href={csv} className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
          Download CSV
        </a>
        <a href={print} className={buttonClasses("secondary", "sm", "no-underline hover:no-underline")}>
          Print view
        </a>
      </div>
      <ol className="m-0 mt-3 flex list-none flex-col p-0">
        {entries.map((a, i) => (
          <li key={i} className="flex flex-col gap-0.5 border-t border-divider py-2">
            <span className="flex justify-between gap-3 text-[12px] text-muted">
              <span className="tabular-nums">{a.when}</span>
              <span>{a.who}</span>
            </span>
            <span>{a.what}</span>
            {a.comment && <span className="whitespace-pre-wrap break-words text-[12px] text-ink-secondary">Comment: {a.comment}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
