// Model prices and cost arithmetic. Prices are US dollars per million tokens.
//
// Source: Anthropic's published model table as cached in the claude-api reference on 2026-11-03.
// CHECK THESE AGAINST https://platform.claude.com/docs/en/about-claude/pricing BEFORE RELYING ON
// COST FIGURES: the measured cost per invoice is only as right as this table. Update PRICES_AS_OF
// when you do.

export const PRICES_AS_OF = "2026-11-03";

export type ModelId = "claude-haiku-5-5" | "claude-sonnet-5-5";

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

type Price = {
  input: number; // $ per million input tokens
  output: number; // $ per million output tokens
  /** Haiku 5.5 charges more for prompts over 100K tokens. */
  longPromptThreshold?: number;
  longInput?: number;
  longOutput?: number;
};

export const PRICES: Record<ModelId, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, longPromptThreshold: 100_000, longInput: 0.5, longOutput: 2.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
};

const CACHE_READ_MULTIPLIER = 0.1; // of the input price
const CACHE_WRITE_MULTIPLIER = 1.25;

export const MODEL_LABEL: Record<ModelId, string> = { "claude-haiku-5-5": "Haiku 5.5", "claude-sonnet-5-5": "Sonnet 5.5" };

export function costUsd(model: ModelId, u: Usage): number {
  const p = PRICES[model];
  const totalPrompt = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
  const long = p.longPromptThreshold !== undefined && totalPrompt > p.longPromptThreshold;
  const inRate = long ? (p.longInput ?? p.input) : p.input;
  const outRate = long ? (p.longOutput ?? p.output) : p.output;
  const usd =
    (u.inputTokens * inRate + u.cacheReadTokens * inRate * CACHE_READ_MULTIPLIER + u.cacheWriteTokens * inRate * CACHE_WRITE_MULTIPLIER + u.outputTokens * outRate) / 1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}

/** Dollars to pence at the configured rate, to four decimal places (most invoices cost well under 1p). */
export function usdToPence(usd: number, usdGbpRate: number): number {
  return Math.round(usd * usdGbpRate * 100 * 1e4) / 1e4;
}

/** The most a reply may contain, reasoning included. The API stops at this, so it bounds the output cost. */
export const MAX_OUTPUT_TOKENS = 16_000;

/**
 * A worst-case estimate of one call, used to stop BEFORE a call that could breach the spending limit,
 * and as the cost of an attempt that may have been billed but returned nothing. Output is priced at
 * MAX_OUTPUT_TOKENS (the hard ceiling the request sets); input is a generous allowance for the prompt,
 * schema and document. Real usage is measured from the response afterwards.
 */
export function estimateCallUsd(model: ModelId, file: { pages: number; isImage: boolean }): number {
  const promptTokens = 3_000; // instructions and schema
  const documentTokens = file.isImage ? 6_000 : file.pages * 4_000;
  return costUsd(model, { inputTokens: promptTokens + documentTokens, outputTokens: MAX_OUTPUT_TOKENS, cacheReadTokens: 0, cacheWriteTokens: 0 });
}
