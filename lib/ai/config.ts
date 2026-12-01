import { AiConfigError } from "./errors.ts";
import { parseCap } from "./spend.ts";

export type AiMode = "fixture" | "live";

export function aiMode(env: Record<string, string | undefined> = process.env): AiMode {
  const v = (env.AI_PROVIDER ?? "fixture").trim().toLowerCase();
  if (v !== "fixture" && v !== "live") throw new AiConfigError("AI_PROVIDER must be fixture or live.");
  return v;
}

export type LiveConfig = { apiKey: string; capUsd: number; usdGbpRate: number };

/**
 * Everything live AI needs, or an error naming the VARIABLE to fix (never its value). Fails closed:
 * no key, no spending limit, or no exchange rate means nothing is sent to the AI provider.
 */
export function liveConfig(env: Record<string, string | undefined> = process.env): LiveConfig {
  const missing: string[] = [];
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) missing.push("ANTHROPIC_API_KEY");
  const capUsd = parseCap(env.AI_SPEND_CAP_USD);
  if (capUsd === null) missing.push("AI_SPEND_CAP_USD (a positive number of US dollars)");
  const rate = Number(env.USD_GBP_RATE);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 5) missing.push("USD_GBP_RATE (for example 0.79)");
  if (missing.length) throw new AiConfigError(`Live AI is not configured. Check: ${missing.join(", ")}.`);
  return { apiKey: apiKey as string, capUsd: capUsd as number, usdGbpRate: rate };
}

/** The exchange rate alone, for pence figures in fixture mode (falls back to a nominal rate). */
export function usdGbpRate(env: Record<string, string | undefined> = process.env): number {
  const rate = Number(env.USD_GBP_RATE);
  return Number.isFinite(rate) && rate > 0 && rate <= 5 ? rate : 0.79;
}

/** Names only: which live settings are present. Used by preflight checks, never prints values. */
export function liveReadiness(env: Record<string, string | undefined> = process.env): Record<string, boolean> {
  return {
    AI_PROVIDER_is_live: (env.AI_PROVIDER ?? "").trim().toLowerCase() === "live",
    ANTHROPIC_API_KEY: !!env.ANTHROPIC_API_KEY?.trim(),
    AI_SPEND_CAP_USD: parseCap(env.AI_SPEND_CAP_USD) !== null,
    USD_GBP_RATE: Number.isFinite(Number(env.USD_GBP_RATE)) && Number(env.USD_GBP_RATE) > 0,
  };
}
