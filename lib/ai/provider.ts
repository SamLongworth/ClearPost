import type { AcceptedMime } from "../intake/limits.ts";
import type { ModelId, Usage } from "./pricing.ts";

export type Effort = "low" | "medium" | "high";

/** First pass is the cheap model; it is retried once on the stronger model when validation fails. */
export const FIRST_PASS: { model: ModelId; effort: Effort } = { model: "claude-haiku-5-5", effort: "low" };
export const SECOND_PASS: { model: ModelId; effort: Effort } = { model: "claude-sonnet-5-5", effort: "medium" };

export type ProviderCall = { bytes: Uint8Array; mime: AcceptedMime; model: ModelId; effort: Effort };

export type ProviderResult = {
  /** The parsed JSON the model returned, or null if there was none or it was not valid JSON. */
  rawJson: unknown | null;
  stopReason: "end_turn" | "max_tokens" | "refusal" | "other";
  usage: Usage;
  latencyMs: number;
  /** The model the provider says actually answered, and its stop reason exactly as sent (for audit). */
  responseModel?: string | null;
  rawStopReason?: string | null;
};

/** One way of getting a document read. Live calls the Anthropic API; fixture replays recorded results. */
export interface ExtractionProvider {
  readonly name: "anthropic" | "fixture";
  extract(call: ProviderCall): Promise<ProviderResult>;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
