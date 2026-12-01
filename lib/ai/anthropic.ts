import Anthropic from "@anthropic-ai/sdk";
import { RateLimitError } from "../xero/errors.ts";
import { AiRequestError, AiTransientError } from "./errors.ts";
import { SYSTEM_PROMPT, USER_INSTRUCTION } from "./prompt.ts";
import type { ExtractionProvider, ProviderCall, ProviderResult } from "./provider.ts";
import { EXTRACTION_SCHEMA } from "./schema.ts";

/*
  The live provider. One call = one document, with a fixed prompt and a fixed schema. No tenant data,
  no tools, no other documents. Errors are translated into our own types so that nothing the provider
  sends back (which can echo request content) ever reaches a log or an error message.
*/

function mapError(err: unknown): Error {
  if (err instanceof Anthropic.RateLimitError) {
    const retry = Number(err.headers?.get?.("retry-after"));
    return new RateLimitError(Number.isFinite(retry) && retry > 0 ? retry : 60, null, "Anthropic");
  }
  if (err instanceof Anthropic.APIConnectionError) return new AiTransientError("Could not reach the AI provider.");
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === "number" ? err.status : 0;
    if (status >= 500 || status === 408 || status === 409 || status === 529) return new AiTransientError(`The AI provider returned HTTP ${status}.`);
    return new AiRequestError(status, "reading a document");
  }
  return new AiTransientError("The AI provider call failed.");
}

export function createAnthropicProvider(apiKey: string): ExtractionProvider {
  // The SDK retries connection errors, 408/409/429 and 5xx twice with backoff. Timeouts count as connection errors.
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 180_000 });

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
          max_tokens: 16_000,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [documentBlock, { type: "text", text: USER_INSTRUCTION }] }],
          output_config: { effort: call.effort, format: { type: "json_schema", schema: EXTRACTION_SCHEMA } },
        });
      } catch (err) {
        throw mapError(err);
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
      };
    },
  };
}
