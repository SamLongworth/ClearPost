// Errors from the AI layer. Messages are ours: they never contain prompts, document contents, model output or keys.

/**
 * Network failure, timeout or a 5xx from the AI provider: worth retrying with backoff.
 * `mayHaveBeenBilled` is true when no response came back (timeout, dropped connection): the provider may
 * have finished the work and charged for it, so the attempt is counted against the spending limit at its
 * worst-case cost. An error RESPONSE (5xx, 429) is not charged.
 */
export class AiTransientError extends Error {
  public readonly mayHaveBeenBilled: boolean;
  constructor(message: string, mayHaveBeenBilled = false) {
    super(message);
    this.name = "AiTransientError";
    this.mayHaveBeenBilled = mayHaveBeenBilled;
  }
}

/** The AI provider rejected the request (bad key, bad request, file it cannot accept). Not retried. */
export class AiRequestError extends Error {
  public readonly status: number;
  constructor(status: number, context: string) {
    super(`The AI provider returned HTTP ${status} for ${context}.`);
    this.name = "AiRequestError";
    this.status = status;
  }
}

/** The spending limit would be exceeded by the next call, so it was not made. */
export class SpendCapError extends Error {
  public readonly capUsd: number;
  public readonly spentUsd: number;
  public readonly scope: "run" | "global" | "tenant";
  constructor(capUsd: number, spentUsd: number, scope: "run" | "global" | "tenant" = "run") {
    const label = scope === "tenant" ? "this client's AI spending limit" : scope === "global" ? "the AI spending limit" : "the AI spending limit for this run";
    super(`${label[0].toUpperCase()}${label.slice(1)} of $${capUsd.toFixed(2)} would be exceeded (about $${spentUsd.toFixed(4)} already used or reserved). Nothing further was sent.`);
    this.name = "SpendCapError";
    this.capUsd = capUsd;
    this.spentUsd = spentUsd;
    this.scope = scope;
  }
}

/** Live AI is switched on but not safely configured. Fails closed. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}
