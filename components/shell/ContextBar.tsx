import { formatSyncTime, recentMonths } from "@/lib/format";
import { Select } from "@/components/ui/Field";

type XeroState = { orgName: string | null; status: string; lastSyncedAt: string | null } | null;

function syncIndicator(xero: XeroState): { square: string; text: string } {
  if (!xero || xero.status === "disconnected" || xero.status === "revoked") {
    return { square: "bg-check-warn", text: "Xero not connected" };
  }
  if (xero.status === "needs_reauth") return { square: "bg-check-fail", text: "Xero needs reconnecting" };
  if (!xero.lastSyncedAt) return { square: "bg-check-warn", text: "Xero not yet synced" };
  return { square: "bg-check-pass", text: `Xero synced ${formatSyncTime(xero.lastSyncedAt)}` };
}

/**
 * Entity and period selectors, currency, and the last Xero sync to the second.
 * In v1 the entity is the tenant's own Xero organisation, and neither select
 * filters data yet.
 */
export function ContextBar({ entityName, xero }: { entityName: string; xero: XeroState }) {
  const months = recentMonths(12);
  const sync = syncIndicator(xero);
  return (
    <div
      role="group"
      aria-label="Entity and period"
      className="flex h-(--h-contextbar) flex-wrap items-center gap-5 border-b border-line bg-surface px-8 text-[12px] text-muted"
    >
      <label className="flex items-center gap-2">
        Entity
        <Select size="context" defaultValue={entityName}>
          <option>{entityName}</option>
        </Select>
      </label>
      <label className="flex items-center gap-2">
        Period
        <Select size="context" defaultValue={months[0].value}>
          {months.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </Select>
      </label>
      <span>
        Currency <span className="font-medium text-ink">GBP</span>
      </span>
      <span className="ml-auto flex items-center gap-1.5">
        <span className={`inline-block size-1.5 ${sync.square}`} aria-hidden="true" />
        {sync.text}
      </span>
    </div>
  );
}
