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

/**
 * Xero rejected a request as invalid (HTTP 400 ValidationException). Carries only Xero's validation
 * message texts, joined and capped at 300 characters (they name fields and codes, never tokens), never the
 * response body. Shown to admins and approvers only, and never sent to error reporting.
 */
export class XeroValidationError extends Error {
  public readonly xeroMessage: string;
  constructor(xeroMessage: string, context: string) {
    super(`Xero rejected ${context} as invalid.`);
    this.name = "XeroValidationError";
    this.xeroMessage = xeroMessage.slice(0, 300);
  }
}

/** Posting must wait for a person (for example Xero needs reconnecting): requeue later, using no attempt. */
export class XeroWaitError extends Error {
  public readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds = 3600) {
    super(message);
    this.name = "XeroWaitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
