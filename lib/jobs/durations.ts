import { REQUEST_TIMEOUT_MS } from "@/lib/ai/anthropic";

/*
  The longest each kind of job can take (review Tier 2, T2.5). A worker claims a job only if this much time is
  still left before its function is stopped (Vercel's maxDuration), so a job is never killed halfway; a killed
  job used to be claimed again and again, paying for an AI read each time.
*/
const QUICK_MS = 45_000;
export const LONGEST_JOB_MS: Record<string, number> = {
  // Reading: a first pass, and possibly a second, each up to the AI request timeout.
  "invoice.extract": 2 * REQUEST_TIMEOUT_MS + 20_000,
  // The checks: at most one AI coding call.
  "invoice.check": REQUEST_TIMEOUT_MS + 20_000,
  // Posting: several Xero calls, each with a 30 s timeout, and the attachment.
  "invoice.post": 150_000,
  "xero.sync": 120_000,
  "supplier.bank_recheck": 60_000,
};
export const longestJobMs = (type: string): number => LONGEST_JOB_MS[type] ?? QUICK_MS;

/** The job types that fit in `remainingMs`: null when every type fits (no filter), [] when none does. */
export function typesThatFit(remainingMs: number, allTypes: readonly string[]): string[] | null {
  const fit = allTypes.filter((t) => longestJobMs(t) <= remainingMs);
  return fit.length === allTypes.length ? null : fit;
}

/** When a function that started at `startedAt` with Vercel's `maxDurationSeconds` is stopped, less a margin. */
export const functionEndsAt = (startedAt: number, maxDurationSeconds: number): number => startedAt + maxDurationSeconds * 1000 - 5_000;

/**
 * Server actions that start a worker afterwards (decisions, the portal, department approvals) run in the function
 * of the page that hosts them; those pages set maxDuration = 300 (review-queue/[id], portal/[id],
 * settings/budget-holders).
 */
export const ACTION_MAX_DURATION_S = 300;
