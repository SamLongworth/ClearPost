import { SpendCapError } from "./errors.ts";

/*
  A hard spending limit for live AI use.

  Every live call goes through a guard in two steps:
   1. reserve(estimate): BEFORE the call, atomically check that money already spent + money reserved by
      calls still in flight + a worst-case estimate of this call stays within the limit, and reserve the
      estimate. If not, throw SpendCapError and the call is never made.
   2. settle(ticket, actual): AFTER the call (or its failure), replace the reservation by what it really
      cost: the measured cost, the worst-case estimate if the call may have been billed without returning
      anything, or zero if it certainly was not.

  Implementations:
   - RunSpendGuard: in memory, for one process (eval runs, scripts).
   - the database guard (modules/ap/pipeline/spendLedger.ts) for the running app: reservations are rows,
     taken under a lock, so concurrent workers cannot all pass the check against the same total. It
     enforces both the global limit (AI_SPEND_CAP_USD) and a per-tenant limit (AI_TENANT_SPEND_CAP_USD)
     over a rolling 24 hours.
  If the limits are missing or invalid, live AI refuses to run.
*/

export type SpendTicket = { id: string | null; estimateUsd: number };

export interface SpendGuard {
  /** Reserves `estimateUsd`, or throws SpendCapError if that could pass a limit. */
  reserve(estimateUsd: number): Promise<SpendTicket>;
  /** Replaces the reservation with the actual cost (0 releases it). */
  settle(ticket: SpendTicket, actualUsd: number): Promise<void>;
}

export function parseCap(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export class RunSpendGuard implements SpendGuard {
  private spent = 0;
  private reserved = 0;
  private readonly cap: number;

  constructor(capUsd: number) {
    if (!Number.isFinite(capUsd) || capUsd <= 0) throw new Error("The spending limit must be a positive number of dollars.");
    this.cap = capUsd;
  }

  async reserve(estimateUsd: number): Promise<SpendTicket> {
    // Synchronous check-and-add: JavaScript runs this without interleaving, so concurrent callers in one
    // process cannot both pass against the same total.
    if (this.spent + this.reserved + estimateUsd > this.cap) throw new SpendCapError(this.cap, this.spent + this.reserved, "run");
    this.reserved += estimateUsd;
    return { id: null, estimateUsd };
  }

  async settle(ticket: SpendTicket, actualUsd: number): Promise<void> {
    this.reserved = Math.max(0, this.reserved - ticket.estimateUsd);
    this.spent += actualUsd;
  }

  get spentUsd(): number {
    return this.spent;
  }

  get reservedUsd(): number {
    return this.reserved;
  }

  get capUsd(): number {
    return this.cap;
  }
}

/** For fixture mode and tests: nothing is ever spent. */
export class NoSpendGuard implements SpendGuard {
  async reserve(estimateUsd: number): Promise<SpendTicket> {
    return { id: null, estimateUsd };
  }
  async settle(): Promise<void> {}
}
