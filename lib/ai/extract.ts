import type { AcceptedMime } from "../intake/limits.ts";
import { costUsd, estimateCallUsd } from "./pricing.ts";
import type { ModelId, Usage } from "./pricing.ts";
import { FIRST_PASS, SECOND_PASS } from "./provider.ts";
import type { ExtractionProvider } from "./provider.ts";
import { parseExtraction } from "./schema.ts";
import type { Extraction } from "./schema.ts";
import type { SpendGuard } from "./spend.ts";
import { validateExtraction } from "./validate.ts";
import type { Problem } from "./validate.ts";

/*
  Reads one document: the cheap model first, and ONE retry on the stronger model if code validation fails
  or the model reports low confidence. The model only extracts. Nothing in this file (or its output) is a
  decision: statuses, checks, tax types and nominal codes are decided elsewhere, in code.
*/

export type CallRecord = {
  purpose: "extract" | "extract_escalated";
  model: ModelId;
  usage: Usage;
  latencyMs: number;
  costUsd: number;
  outcome: "ok" | "invalid" | "refusal";
  problems: Problem[];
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
  unknownKeys: string[];
};

/** Thrown when a call could not be made or failed after earlier calls succeeded, so their cost is still recorded. */
export class ExtractionInterrupted extends Error {
  public readonly calls: CallRecord[];
  public readonly cause: unknown;
  constructor(calls: CallRecord[], cause: unknown) {
    super(cause instanceof Error ? cause.message : "Extraction was interrupted.");
    this.name = "ExtractionInterrupted";
    this.calls = calls;
    this.cause = cause;
  }
}

export type ExtractInput = { bytes: Uint8Array; mime: AcceptedMime; pages: number };
export type ExtractDeps = { provider: ExtractionProvider; guard: SpendGuard; now?: () => Date };

export async function extractDocument(input: ExtractInput, deps: ExtractDeps): Promise<ExtractionOutcome> {
  const now = deps.now ?? (() => new Date());
  const calls: CallRecord[] = [];
  const isImage = input.mime !== "application/pdf";
  let unknownKeys: string[] = [];

  async function attempt(pass: typeof FIRST_PASS, purpose: CallRecord["purpose"]): Promise<{ extraction: Extraction | null; problems: Problem[] }> {
    try {
      await deps.guard.check(estimateCallUsd(pass.model, { pages: input.pages, isImage }));
    } catch (err) {
      throw new ExtractionInterrupted(calls, err);
    }
    let result;
    try {
      result = await deps.provider.extract({ bytes: input.bytes, mime: input.mime, model: pass.model, effort: pass.effort });
    } catch (err) {
      throw new ExtractionInterrupted(calls, err);
    }
    const cost = costUsd(pass.model, result.usage);
    deps.guard.record(cost);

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
        unknownKeys = parsed.unknownKeys;
        problems = validateExtraction(parsed.value, now());
      }
    }
    if (outcome !== "refusal" && problems.length > 0) outcome = "invalid";
    calls.push({ purpose, model: pass.model, usage: result.usage, latencyMs: result.latencyMs, costUsd: cost, outcome, problems });
    return { extraction, problems };
  }

  const first = await attempt(FIRST_PASS, "extract");
  if (first.extraction && first.problems.length === 0) {
    return { extraction: first.extraction, problems: [], calls, escalated: false, firstPassProblems: [], finalModel: FIRST_PASS.model, declined: false, unknownKeys };
  }

  const second = await attempt(SECOND_PASS, "extract_escalated");
  const useSecond = second.extraction !== null;
  const extraction = useSecond ? second.extraction : first.extraction;
  const problems = useSecond ? second.problems : first.problems;
  const finalModel = extraction ? (useSecond ? SECOND_PASS.model : FIRST_PASS.model) : null;
  const declined = extraction === null && calls.some((c) => c.outcome === "refusal");
  return { extraction, problems, calls, escalated: true, firstPassProblems: first.problems, finalModel, declined, unknownKeys };
}
