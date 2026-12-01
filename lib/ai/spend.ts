import { SpendCapError } from "./errors.ts";

/*
  A hard spending limit for live AI use.

  Every live call goes through a guard. BEFORE a call it checks that (money already spent + a pessimistic
  estimate of this call) stays within the limit; if not, it throws SpendCapError and the call is never made.
  AFTER a call it records the measured cost.

  Two guards share the same rule:
   - RunSpendGuard: counts spend within one process (eval runs, scripts).
   - ledger-backed guard (see modules/ap/pipeline/spendLedger.ts): counts the last 24 hours of recorded
     ai_calls across all tenants, so the running app cannot exceed the limit in a day either.
  The limit comes from AI_SPEND_CAP_USD. If it is missing or invalid, live AI refuses to run.
*/

export interface SpendGuard {
  /** Throws SpendCapError if making a call estimated at `estimateUsd` could pass the limit. */
  check(estimateUsd: number): Promise<void>;
  /** Records the measured cost of a call that was made. */
  record(costUsd: number): void;
}

export function parseCap(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export class RunSpendGuard implements SpendGuard {
  private spent = 0;
  private readonly cap: number;

  constructor(capUsd: number) {
    if (!Number.isFinite(capUsd) || capUsd <= 0) throw new Error("The spending limit must be a positive number of dollars.");
    this.cap = capUsd;
  }

  async check(estimateUsd: number): Promise<void> {
    if (this.spent + estimateUsd > this.cap) throw new SpendCapError(this.cap, this.spent);
  }

  record(costUsd: number): void {
    this.spent += costUsd;
  }

  get spentUsd(): number {
    return this.spent;
  }

  get capUsd(): number {
    return this.cap;
  }
}

/** For fixture mode and tests: nothing is ever spent. */
export class NoSpendGuard implements SpendGuard {
  async check(): Promise<void> {}
  record(): void {}
}
