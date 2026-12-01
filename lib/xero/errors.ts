// Error types for Xero calls. Messages are ours and never contain tokens or response bodies.

/** The refresh token is no longer valid: a person must reconnect Xero. */
export class ReauthRequiredError extends Error {
  constructor(message = "Xero needs to be reconnected.") {
    super(message);
    this.name = "ReauthRequiredError";
  }
}

/** Xero returned 429, or we are about to exhaust the minute allowance. */
export class RateLimitError extends Error {
  public readonly retryAfterSeconds: number;
  public readonly problem: string | null;
  public readonly source: string;

  constructor(retryAfterSeconds: number, problem: string | null = null, source = "Xero") {
    super(`${source} rate limit reached${problem ? ` (${problem})` : ""}. Retry after ${retryAfterSeconds}s.`);
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
    this.problem = problem;
    this.source = source;
  }
}

/** Network failure, timeout or 5xx: worth retrying with backoff. */
export class TransientXeroError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransientXeroError";
  }
}

/** Any other non-success response. Carries the status only. */
export class XeroRequestError extends Error {
  public readonly status: number;
  constructor(status: number, context: string) {
    super(`Xero returned HTTP ${status} for ${context}.`);
    this.name = "XeroRequestError";
    this.status = status;
  }
}
