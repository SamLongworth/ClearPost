import { AiConfigError, AiRequestError, SpendCapError } from "@/lib/ai/errors";
import { RateLimitError, ReauthRequiredError, XeroWaitError } from "@/lib/xero/errors";

/*
  Retry policy for failed jobs (pure, unit-tested).
  - Rate limited: wait exactly Retry-After and do not count the attempt.
  - Re-authorisation needed: stop (dead). Retrying cannot help until a person reconnects.
  - Waiting for a person (posting while Xero is disconnected): check again later, without using an attempt.
  - Anything else: exponential backoff from 30s, capped at 1 hour, with up to 10% jitter.
  - Out of attempts: dead (the dead-letter state, shown in the error view from Week 3).
*/

export const BASE_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 60 * 60_000;

export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
  return Math.round(exp + exp * 0.1 * random());
}

export type JobLike = { attempts: number; max_attempts: number };

export type FailureDecision =
  | { status: "queued"; runAfter: Date; attempts: number }
  | { status: "dead"; attempts: number };

export function decideFailure(job: JobLike, err: unknown, now: Date = new Date(), random: () => number = Math.random): FailureDecision {
  if (err instanceof ReauthRequiredError) return { status: "dead", attempts: job.attempts };
  // The AI provider rejected the request itself (bad key, unacceptable file): retrying cannot help.
  if (err instanceof AiRequestError) return { status: "dead", attempts: job.attempts };
  // Spending limit reached, or live AI not configured: wait an hour without using up an attempt.
  if (err instanceof SpendCapError || err instanceof AiConfigError) {
    return { status: "queued", runAfter: new Date(now.getTime() + 60 * 60_000), attempts: Math.max(0, job.attempts - 1) };
  }
  if (err instanceof XeroWaitError) {
    return { status: "queued", runAfter: new Date(now.getTime() + err.retryAfterSeconds * 1000), attempts: Math.max(0, job.attempts - 1) };
  }
  if (err instanceof RateLimitError) {
    return {
      status: "queued",
      runAfter: new Date(now.getTime() + err.retryAfterSeconds * 1000),
      attempts: Math.max(0, job.attempts - 1),
    };
  }
  if (job.attempts >= job.max_attempts) return { status: "dead", attempts: job.attempts };
  return { status: "queued", runAfter: new Date(now.getTime() + backoffMs(job.attempts, random)), attempts: job.attempts };
}
