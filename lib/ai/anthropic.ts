import Anthropic from "@anthropic-ai/sdk";
import { RateLimitError } from "../xero/errors.ts";
import { AiRequestError, AiTransientError } from "./errors.ts";
import { MAX_OUTPUT_TOKENS } from "./pricing.ts";
import { SYSTEM_PROMPT, USER_INSTRUCTION } from "./prompt.ts";
import type { ExtractionProvider, ProviderCall, ProviderResult } from "./provider.ts";
import { EXTRACTION_SCHEMA } from "./schema.ts";

/*
  The live provider. One call = one document, with a fixed prompt and a fixed schema. No tenant data,
  no tools, no other documents. Errors are translated into our own types so that nothing the provider
  sends back (which can echo request content) ever reaches a log or an error message.

  The SDK's own retries are switched OFF (maxRetries: 0). Every attempt is one call through the spending
  guard and is recorded; retrying is the job queue's decision, not a hidden loop inside the SDK.
  The SDK's logging is switched off too, so a stray ANTHROPIC_LOG=debug can never print a document.
*/

export const REQUEST_TIMEOUT_MS = 120_000;

export function mapProviderError(err: unknown): Error {
  if (err instanceof Anthropic.RateLimitError) {
    const retry = Number(err.headers?.get?.("retry-after"));
    return new RateLimitError(Number.isFinite(retry) && retry > 0 ? retry : 60, null, "Anthropic");
  }
  // No response at all (timeout, dropped connection): the provider may have done the work and charged.
  if (err instanceof Anthropic.APIConnectionError) return new AiTransientError("No response from the AI provider.", true);
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === "number" ? err.status : 0;
    if (status >= 500 || status === 408 || status === 409 || status === 529) return new AiTransientError(`The AI provider returned HTTP ${status}.`, false);
    return new AiRequestError(status, "reading a document");
  }
  return new AiTransientError("The AI provider call failed.", true);
}

export function createAnthropicProvider(apiKey: string, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): ExtractionProvider {
  const client = new Anthropic({
    apiKey,
    maxRetries: 0,
    timeout: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
    logLevel: "off",
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  return {
    name: "anthropic",
    async extract(call: ProviderCall): Promise<ProviderResult> {
      const started = Date.now();
      const data = Buffer.from(call.bytes).toString("base64");
      const documentBlock =
        call.mime === "application/pdf"
          ? ({ type: "document", source: { type: "base64", media_type: "application/pdf", data } } as const)
          : ({ type: "image", source: { type: "base64", media_type: call.mime, data } } as const);

      let response;
      try {
        response = await client.messages.create({
          model: call.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [documentBlock, { type: "text", text: USER_INSTRUCTION }] }],
          output_config: { effort: call.effort, format: { type: "json_schema", schema: EXTRACTION_SCHEMA } },
        });
      } catch (err) {
        throw mapProviderError(err);
      }

      const textBlock = response.content.find((b) => b.type === "text");
      let rawJson: unknown | null = null;
      if (textBlock && textBlock.type === "text") {
        try {
          rawJson = JSON.parse(textBlock.text);
        } catch {
          rawJson = null;
        }
      }
      const stop = response.stop_reason;
      return {
        rawJson,
        stopReason: stop === "end_turn" ? "end_turn" : stop === "max_tokens" ? "max_tokens" : stop === "refusal" ? "refusal" : "other",
        usage: {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
          cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        },
        latencyMs: Date.now() - started,
        responseModel: typeof response.model === "string" ? response.model.slice(0, 64) : null,
        rawStopReason: typeof stop === "string" ? stop.slice(0, 32) : null,
      };
    },
  };
}
