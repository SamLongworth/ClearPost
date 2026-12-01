// Errors from the AI layer. Messages are ours: they never contain prompts, document contents, model output or keys.

/** Network failure, timeout or a 5xx from the AI provider: worth retrying with backoff. */
export class AiTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiTransientError";
  }
}

/** The AI provider rejected the request (bad key, bad request). Carries the status code only. */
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
  constructor(capUsd: number, spentUsd: number) {
    super(`The AI spending limit of $${capUsd.toFixed(2)} would be exceeded (about $${spentUsd.toFixed(4)} already used). Nothing further was sent.`);
    this.name = "SpendCapError";
    this.capUsd = capUsd;
    this.spentUsd = spentUsd;
  }
}

/** Live AI is switched on but not safely configured. Fails closed. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}
