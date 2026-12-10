import type { AcceptedMime } from "../intake/limits.ts";
import { RateLimitError } from "../xero/errors.ts";
import { AiRequestError, AiTransientError } from "./errors.ts";
import { costUsd, estimateCallUsd } from "./pricing.ts";
import type { ModelId, Usage } from "./pricing.ts";
import { FIRST_PASS, SECOND_PASS, ZERO_USAGE } from "./provider.ts";
import type { ExtractionProvider } from "./provider.ts";
import { parseExtraction } from "./schema.ts";
import type { Extraction } from "./schema.ts";
import type { SpendGuard, SpendTicket } from "./spend.ts";
import { validateExtraction } from "./validate.ts";
import type { Problem } from "./validate.ts";

/*
  Reads one document: the cheap model first, and ONE retry on the stronger model if code validation fails
  or the model reports low confidence. The model only extracts. Nothing in this file (or its output) is a
  decision: statuses, checks, tax types and nominal codes are decided elsewhere, in code.

  Every attempt reserves its worst-case cost with the spending guard before it is made, and is settled
  afterwards. An attempt that may have been billed without returning anything (timeout, dropped
  connection) is recorded at its worst-case cost, so the limit and the cost figures never under-count.
*/

export type CallRecord = {
  purpose: "extract" | "extract_escalated" | "coding";
  model: ModelId;
  usage: Usage;
  latencyMs: number;
  costUsd: number;
  /** True when no response came back and the cost is the worst-case estimate, not a measurement. */
  costIsEstimate: boolean;
  outcome: "ok" | "invalid" | "refusal" | "error";
  problems: Problem[];
  /** The spending reservation this call holds until it is recorded (database guard only). */
  ticketId: string | null;
  /** The model that actually answered and its stop reason as sent; null when no reply came back. */
  responseModel: string | null;
  stopReason: string | null;
};

export type ExtractionOutcome = {
  extraction: Extraction | null;
  /** Problems that remain in the final reading (empty = clean). */
  problems: Problem[];
  calls: CallRecord[];
  escalated: boolean;
  /** Why the first pass was not accepted (empty if it was). */
  firstPassProblems: Problem[];
  finalModel: ModelId | null;
  declined: boolean;
  /** Fields outside the schema in ANY reply (both passes), e.g. a decision an injected document asked for. */
  unknownKeys: string[];
  /** The first pass's reading when it was not accepted (for evals and diagnosis); null otherwise. Never stored. */
  firstPassExtraction: Extraction | null;
  /** The second pass was interrupted, so the first pass's (already paid) reading is used, problems and all. */
  escalationInterrupted?: boolean;
};

/** Thrown when a call could not be made or failed, carrying the calls already made so their cost is recorded. */
export class ExtractionInterrupted extends Error {
  public readonly calls: CallRecord[];
  public readonly reason: unknown;
  constructor(calls: CallRecord[], reason: unknown) {
    super(reason instanceof Error ? reason.message : "Extraction was interrupted.");
    this.name = "ExtractionInterrupted";
    this.calls = calls;
    this.reason = reason;
  }
}

export type ExtractInput = { bytes: Uint8Array; mime: AcceptedMime; pages: number };
export type ExtractDeps = { provider: ExtractionProvider; guard: SpendGuard; now?: () => Date };

/** Could the provider have charged for an attempt that ended in this error? Unknown failures count as yes. */
export function mayHaveBeenBilled(provider: ExtractionProvider, err: unknown): boolean {
  if (provider.name !== "anthropic") return false; // fixture mode never spends
  if (err instanceof AiRequestError || err instanceof RateLimitError) return false; // an error response is not charged
  if (err instanceof AiTransientError) return err.mayHaveBeenBilled;
  return true;
}

export async function extractDocument(input: ExtractInput, deps: ExtractDeps): Promise<ExtractionOutcome> {
  const now = deps.now ?? (() => new Date());
  const calls: CallRecord[] = [];
  const isImage = input.mime !== "application/pdf";
  const unknown = new Set<string>();

  async function attempt(pass: typeof FIRST_PASS, purpose: CallRecord["purpose"]): Promise<{ extraction: Extraction | null; problems: Problem[] }> {
    const estimate = estimateCallUsd(pass.model, { pages: input.pages, isImage });
    let ticket: SpendTicket;
    try {
      ticket = await deps.guard.reserve(estimate);
    } catch (err) {
      throw new ExtractionInterrupted(calls, err);
    }

    let result;
    try {
      result = await deps.provider.extract({ bytes: input.bytes, mime: input.mime, model: pass.model, effort: pass.effort });
    } catch (err) {
      const billed = mayHaveBeenBilled(deps.provider, err);
      await deps.guard.settle(ticket, billed ? estimate : 0);
      if (billed) {
        calls.push({ purpose, model: pass.model, usage: ZERO_USAGE, latencyMs: 0, costUsd: estimate, costIsEstimate: true, outcome: "error", problems: [], ticketId: ticket.id, responseModel: null, stopReason: null });
      }
      throw new ExtractionInterrupted(calls, err);
    }
    const cost = costUsd(pass.model, result.usage);
    await deps.guard.settle(ticket, cost);

    let extraction: Extraction | null = null;
    let problems: Problem[] = [];
    let outcome: CallRecord["outcome"] = "ok";
    if (result.stopReason === "refusal") {
      problems = [{ kind: "refusal" }];
      outcome = "refusal";
    } else if (result.stopReason === "max_tokens") {
      problems = [{ kind: "truncated" }];
    } else {
      const parsed = parseExtraction(result.rawJson);
      if (!parsed.ok) problems = [{ kind: "schema" }];
      else {
        extraction = parsed.value;
        for (const k of parsed.unknownKeys) unknown.add(k);
        problems = validateExtraction(parsed.value, now());
      }
    }
    if (outcome !== "refusal" && problems.length > 0) outcome = "invalid";
    calls.push({ purpose, model: pass.model, usage: result.usage, latencyMs: result.latencyMs, costUsd: cost, costIsEstimate: false, outcome, problems, ticketId: ticket.id, responseModel: result.responseModel ?? null, stopReason: result.rawStopReason ?? result.stopReason });
    return { extraction, problems };
  }

  const first = await attempt(FIRST_PASS, "extract");
  if (first.extraction && first.problems.length === 0) {
    return { extraction: first.extraction, problems: [], calls, escalated: false, firstPassProblems: [], finalModel: FIRST_PASS.model, declined: false, unknownKeys: [...unknown], firstPassExtraction: null };
  }

  // If the second pass is interrupted (provider overloaded, spending cap, timeout) the first pass's reading, already
  // paid for, is kept: its problems send the invoice to review. Before, the whole read was retried and the first
  // pass paid for again on every retry (review Tier 2, T2.11). With no usable first reading there is nothing to keep.
  let second: Awaited<ReturnType<typeof attempt>>;
  try {
    second = await attempt(SECOND_PASS, "extract_escalated");
  } catch (err) {
    if (!(err instanceof ExtractionInterrupted) || !first.extraction) throw err;
    return {
      extraction: first.extraction,
      problems: first.problems,
      calls,
      escalated: true,
      firstPassProblems: first.problems,
      finalModel: FIRST_PASS.model,
      declined: false,
      unknownKeys: [...unknown],
      firstPassExtraction: first.extraction,
      escalationInterrupted: true,
    };
  }
  const useSecond = second.extraction !== null;
  const extraction = useSecond ? second.extraction : first.extraction;
  const problems = useSecond ? second.problems : first.problems;
  const finalModel = extraction ? (useSecond ? SECOND_PASS.model : FIRST_PASS.model) : null;
  const declined = extraction === null && calls.some((c) => c.outcome === "refusal");
  return { extraction, problems, calls, escalated: true, firstPassProblems: first.problems, finalModel, declined, unknownKeys: [...unknown], firstPassExtraction: first.extraction };
}
