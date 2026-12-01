import { AiConfigError } from "./errors.ts";
import { parseCap } from "./spend.ts";

export type AiMode = "fixture" | "live";

export function aiMode(env: Record<string, string | undefined> = process.env): AiMode {
  const v = (env.AI_PROVIDER ?? "fixture").trim().toLowerCase();
  if (v !== "fixture" && v !== "live") throw new AiConfigError("AI_PROVIDER must be fixture or live.");
  return v;
}

export type LiveConfig = { apiKey: string; capUsd: number; tenantCapUsd: number | null; usdGbpRate: number };

/**
 * Everything live AI needs, or an error naming the VARIABLE to fix (never its value). Fails closed:
 * no key, no spending limit, or no exchange rate means nothing is sent to the AI provider.
 * The per-tenant limit is required by the running app (see appLiveConfig), not by eval runs.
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
  return { apiKey: apiKey as string, capUsd: capUsd as number, tenantCapUsd: parseCap(env.AI_TENANT_SPEND_CAP_USD), usdGbpRate: rate };
}

/** Live configuration for the running app: also requires the per-tenant limit, at most the global one. */
export function appLiveConfig(env: Record<string, string | undefined> = process.env): LiveConfig & { tenantCapUsd: number } {
  const cfg = liveConfig(env);
  if (cfg.tenantCapUsd === null) throw new AiConfigError("Live AI is not configured. Check: AI_TENANT_SPEND_CAP_USD (a positive number of US dollars).");
  return { ...cfg, tenantCapUsd: Math.min(cfg.tenantCapUsd, cfg.capUsd) };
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
    AI_TENANT_SPEND_CAP_USD: parseCap(env.AI_TENANT_SPEND_CAP_USD) !== null,
    USD_GBP_RATE: Number.isFinite(Number(env.USD_GBP_RATE)) && Number(env.USD_GBP_RATE) > 0,
  };
}
