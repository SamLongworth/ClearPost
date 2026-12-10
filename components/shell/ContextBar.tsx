import Link from "next/link";
import { Suspense } from "react";
import { Select } from "@/components/ui/Field";
import { formatSyncTime, recentMonths } from "@/lib/format";
import { PeriodSelect } from "./PeriodSelect";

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
 * In v1 the entity is the tenant's own Xero organisation. Connection details are only
 * readable after two-step verification (enforced in the database), so without it the
 * bar says so instead of guessing.
 */
export function ContextBar({ entityName, xero, aal2 }: { entityName: string; xero: XeroState; aal2: boolean }) {
  const months = recentMonths(12);
  const sync = syncIndicator(xero);
  return (
    <div
      role="group"
      aria-label="Entity and period"
      className="flex min-h-(--h-contextbar) flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-line bg-surface px-4 py-2 text-[12px] text-muted sm:px-8 sm:py-0"
    >
      <label className="flex items-center gap-2">
        Entity
        <Select size="context" defaultValue={entityName}>
          <option>{entityName}</option>
        </Select>
      </label>
      <label className="flex items-center gap-2">
        Period
        <Suspense fallback={<Select size="context" disabled><option>{months[0].label}</option></Select>}>
          <PeriodSelect months={months} />
        </Suspense>
      </label>
      <span>
        Currency <span className="font-medium text-ink">GBP</span>
      </span>
      {aal2 ? (
        <span className="ml-auto flex items-center gap-1.5">
          <span className={`inline-block size-1.5 ${sync.square}`} aria-hidden="true" />
          {sync.text}
        </span>
      ) : (
        <Link href="/mfa" className="ml-auto">
          Verify with two-step to see Xero status
        </Link>
      )}
    </div>
  );
}
