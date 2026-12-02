import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SpendCapError } from "@/lib/ai/errors";
import type { SpendGuard, SpendTicket } from "@/lib/ai/spend";

/**
 * The spending guard for the running app, backed by the database.
 *
 * reserve() calls ai_reserve_spend, which under a lock sums the last 24 hours of ai_calls plus every
 * reservation still in flight, globally and for this tenant, and reserves the estimate only if both limits
 * hold. Concurrent workers therefore cannot all pass against the same total.
 *
 * settle(ticket, 0) releases the reservation at once (the call was certainly not charged). A non-zero
 * settle does nothing here: the reservation stays until ai_record_calls records the call and releases it
 * in one transaction. If the worker dies first, the reservation expires after 15 minutes.
 */
/**
 * `asOf` is for tests only (exact, independent of earlier runs; migration 0032). The app never sets it, so
 * the limits always count the rolling 24 hours up to now.
 */
export function createLedgerGuard(service: SupabaseClient, tenantId: string, caps: { globalUsd: number; tenantUsd: number; asOf?: Date }): SpendGuard {
  return {
    async reserve(estimateUsd: number): Promise<SpendTicket> {
      const { data, error } = await service.rpc("ai_reserve_spend", {
        p_tenant: tenantId,
        p_estimate: estimateUsd,
        p_global_cap: caps.globalUsd,
        p_tenant_cap: caps.tenantUsd,
        ...(caps.asOf ? { p_as_of: caps.asOf.toISOString() } : {}),
      });
      if (error) throw new Error("Could not check the AI spending limit."); // fail closed: no check, no call
      const row = (data as { reservation_id: string | null; blocked_by: "global" | "tenant" | null; spent_usd: number }[] | null)?.[0];
      if (!row) throw new Error("Could not check the AI spending limit.");
      if (!row.reservation_id) {
        const scope = row.blocked_by === "tenant" ? "tenant" : "global";
        throw new SpendCapError(scope === "tenant" ? caps.tenantUsd : caps.globalUsd, Number(row.spent_usd), scope);
      }
      return { id: row.reservation_id, estimateUsd };
    },
    async settle(ticket: SpendTicket, actualUsd: number): Promise<void> {
      if (actualUsd === 0 && ticket.id) await service.rpc("ai_release_spend", { p_reservation: ticket.id });
    },
  };
}
