import { formatDateTime } from "@/lib/format";
import { acknowledgeInboundAlert } from "../inboundActions";

export type InboundAlert = { id: string; received_at: string; from_address: string | null; status: string; reason: string | null };

/** Emails that could not be fully read stay visible until an admin or approver acknowledges them. */
export function InboundAlerts({ alerts, canAcknowledge }: { alerts: InboundAlert[]; canAcknowledge: boolean }) {
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Emailed invoices that need attention" className="rounded-panel border border-[#E8CF9E] bg-review-bg">
      <h2 className="m-0 border-b border-[#E8CF9E] px-4 py-2.5 text-[13px] font-semibold text-review-fg">
        {alerts.length === 1 ? "1 emailed invoice needs attention" : `${alerts.length} emailed invoices need attention`}
      </h2>
      <ul className="m-0 list-none p-0">
        {alerts.map((a) => (
          <li key={a.id} className="flex items-center gap-4 border-t border-[#F0DDB6] px-4 py-2 first:border-t-0">
            <span className="flex-[0_0_150px] font-mono text-[12px] text-ink-secondary">{formatDateTime(a.received_at)}</span>
            <span className="min-w-0 flex-1 text-ink-secondary">
              {a.from_address ? <span className="font-medium text-ink">{a.from_address}: </span> : null}
              {a.reason ?? "This email could not be read."}
            </span>
            {canAcknowledge && (
              <form action={acknowledgeInboundAlert}>
                <input type="hidden" name="id" value={a.id} />
                <button type="submit" className="h-8 rounded-control border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-surface-subtle">
                  Acknowledge
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
