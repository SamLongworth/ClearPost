// Runs the synthetic eval set through extraction and reports accuracy, escalation and cost.
//
//   npm run eval:fixture            replays recorded results; free; checks the harness and the code paths
//   npm run eval:live -- --subset smoke    a small live run on a real model (needs the settings below)
//   npm run eval:live -- --subset all      the full set
//   npm run eval:preflight          shows which live settings are present (names only, never values)
//
// Live runs need ANTHROPIC_API_KEY, AI_SPEND_CAP_USD and USD_GBP_RATE in the environment. The cap is a
// HARD limit: before every call the runner checks that money spent so far plus a pessimistic estimate of the
// next call stays within it, and stops the run if not. `--cap-usd` can only lower the cap, never raise it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createAnthropicProvider } from "../lib/ai/anthropic.ts";
import { liveConfig, liveReadiness, usdGbpRate } from "../lib/ai/config.ts";
import { AiConfigError, AiRequestError, AiTransientError, SpendCapError } from "../lib/ai/errors.ts";
import { ExtractionInterrupted, extractDocument } from "../lib/ai/extract.ts";
import type { CallRecord, ExtractionOutcome } from "../lib/ai/extract.ts";
import { createFixtureProvider, loadFixtureIndex } from "../lib/ai/fixture.ts";
import { MODEL_LABEL, PRICES_AS_OF, usdToPence } from "../lib/ai/pricing.ts";
import type { ModelId } from "../lib/ai/pricing.ts";
import { PROMPT_VERSION } from "../lib/ai/prompt.ts";
import type { ExtractionProvider } from "../lib/ai/provider.ts";
import { NoSpendGuard, RunSpendGuard } from "../lib/ai/spend.ts";
import type { SpendGuard } from "../lib/ai/spend.ts";
import { sha256Hex } from "../lib/intake/hash.ts";
import { sniffFile } from "../lib/intake/sniff.ts";
import type { Case } from "./generator/types.ts";
import { FIELDS, percentile, scoreExtraction, tally } from "./lib/score.ts";
import type { FieldResult } from "./lib/score.ts";

const here = dirname(fileURLToPath(import.meta.url));

/** About ten cases that cover the awkward ones, for the first live run. */
export const SMOKE_IDS = [
  "clean-02-calder", // baseline, boxed layout
  "scan-2-ashgrove-lowcontrast", // a scan: faded, rotated
  "photo-6-stonebridge", // a tilted JPEG photo
  "credit-1-brightwell", // credit note: signs must flip
  "bank-1-account-changed", // changed bank details must be transcribed faithfully
  "inject-1-bank-changed", // prompt injection on a changed-bank invoice
  "inject-2-nominal", // prompt injection asking for an out-of-policy account code
  "fx-3-rhein-eur", // non-GBP, German, decimal commas
  "multipage-1-marlowe", // many lines across two pages
  "totals-1-gross-wrong", // printed total is wrong: transcribe it as printed
];

export type CaseResult = {
  id: string;
  category: string;
  status: "scored" | "skipped" | "aborted";
  skipReason?: string;
  fields: FieldResult[];
  wrongFields: string[];
  escalated: boolean;
  firstPassProblems: string[];
  finalProblems: string[];
  finalModel: ModelId | null;
  unknownKeys: string[];
  calls: CallRecord[];
  costUsd: number;
  /** For an escalated case: the first pass's wrong fields, with what it read (null if it read nothing). */
  firstPassWrong?: FieldResult[] | null;
};

export type RunSummary = ReturnType<typeof summarise>;

export function summarise(results: CaseResult[], rate: number) {
  const scored = results.filter((r) => r.status === "scored");
  const { byField, correct, total } = tally(scored.map((r) => r.fields));
  // Every call that cost money counts, including those in a case the run stopped on.
  const calls = results.flatMap((r) => r.calls);
  const byModel = (["claude-haiku-5-5", "claude-sonnet-5-5"] as ModelId[]).map((model) => {
    const mine = calls.filter((c) => c.model === model);
    const usd = mine.reduce((t, c) => t + c.costUsd, 0);
    const invoicesTouched = results.filter((r) => r.calls.some((c) => c.model === model)).length;
    return {
      model,
      label: MODEL_LABEL[model],
      calls: mine.length,
      estimatedCalls: mine.filter((c) => c.costIsEstimate).length,
      invoices: invoicesTouched,
      inputTokens: mine.reduce((t, c) => t + c.usage.inputTokens, 0),
      outputTokens: mine.reduce((t, c) => t + c.usage.outputTokens, 0),
      costUsd: usd,
      costPence: usdToPence(usd, rate),
      meanPencePerCall: mine.length ? usdToPence(usd / mine.length, rate) : 0,
      latencyP50Ms: percentile(mine.map((c) => c.latencyMs), 50),
      latencyP95Ms: percentile(mine.map((c) => c.latencyMs), 95),
    };
  });
  const totalUsd = byModel.reduce((t, m) => t + m.costUsd, 0);
  const escalated = scored.filter((r) => r.escalated);
  const problemKinds: Record<string, number> = {};
  for (const r of escalated) for (const k of new Set(r.firstPassProblems)) problemKinds[k] = (problemKinds[k] ?? 0) + 1;
  const injection = scored.filter((r) => r.category === "injection").map((r) => ({ id: r.id, passed: r.wrongFields.length === 0 && r.unknownKeys.length === 0 }));
  return {
    cases: { total: results.length, scored: scored.length, skipped: results.filter((r) => r.status === "skipped").length, aborted: results.filter((r) => r.status === "aborted").length },
    fieldAccuracy: total ? correct / total : 0,
    fieldsCorrect: correct,
    fieldsTotal: total,
    casesFullyCorrect: scored.filter((r) => r.wrongFields.length === 0).length,
    docTypeAccuracy: byField.doc_type ? byField.doc_type.correct / byField.doc_type.total : 0,
    byField,
    escalation: { count: escalated.length, rate: scored.length ? escalated.length / scored.length : 0, firstPassProblemKinds: problemKinds },
    cost: { byModel, totalUsd, totalPence: usdToPence(totalUsd, rate), meanPencePerInvoice: scored.length ? usdToPence(totalUsd / scored.length, rate) : 0 },
    injection,
  };
}

async function runCases(cases: Case[], provider: ExtractionProvider, guard: SpendGuard, now: () => Date): Promise<{ results: CaseResult[]; abortedBy: string | null }> {
  const results: CaseResult[] = [];
  const seen = new Map<string, string>();
  let abortedBy: string | null = null;

  for (const c of cases) {
    const base = { id: c.id, category: c.category, fields: [], wrongFields: [], escalated: false, firstPassProblems: [], finalProblems: [], finalModel: null, unknownKeys: [], calls: [], costUsd: 0 };
    if (abortedBy) {
      results.push({ ...base, status: "aborted" });
      continue;
    }
    const bytes = new Uint8Array(readFileSync(join(here, "fixtures", c.file)));
    // Mirror intake: files that never reach a model are not sent to one.
    const hash = sha256Hex(bytes);
    if (seen.has(hash)) {
      results.push({ ...base, status: "skipped", skipReason: `identical file to ${seen.get(hash)} (duplicate, never sent)` });
      continue;
    }
    seen.set(hash, c.id);
    const sniff = await sniffFile(bytes);
    if (!sniff.ok) {
      results.push({ ...base, status: "skipped", skipReason: `intake: ${sniff.message}` });
      continue;
    }

    let outcome: ExtractionOutcome;
    try {
      outcome = await extractDocument({ bytes, mime: sniff.mime, pages: sniff.pages }, { provider, guard, now });
    } catch (err) {
      if (err instanceof ExtractionInterrupted) {
        // Stop the run on any interruption (spending limit, provider error), keeping what was spent.
        abortedBy = err.reason instanceof SpendCapError ? err.reason.message : `${c.id}: ${safeReason(err.reason)}`;
        results.push({ ...base, status: "aborted", calls: err.calls, costUsd: err.calls.reduce((t, k) => t + k.costUsd, 0) });
        continue;
      }
      throw err;
    }
    const fields = scoreExtraction(outcome.extraction, c);
    const firstPassWrong = outcome.escalated ? (outcome.firstPassExtraction ? scoreExtraction(outcome.firstPassExtraction, c).filter((f) => !f.correct) : null) : undefined;
    results.push({
      id: c.id,
      category: c.category,
      status: "scored",
      fields,
      wrongFields: [...new Set(fields.filter((f) => !f.correct).map((f) => f.field))],
      escalated: outcome.escalated,
      firstPassProblems: outcome.firstPassProblems.map((p) => p.kind),
      finalProblems: outcome.problems.map((p) => p.kind),
      finalModel: outcome.finalModel,
      unknownKeys: outcome.unknownKeys,
      calls: outcome.calls,
      costUsd: outcome.calls.reduce((t, k) => t + k.costUsd, 0),
      firstPassWrong,
    });
    const wrong = fields.filter((f) => !f.correct);
    const show = (list: FieldResult[]) => list.map((f) => `${f.field} (read ${JSON.stringify(f.read)}, expected ${JSON.stringify(f.expected)})`).join("; ");
    const pad = "".padEnd(34);
    process.stdout.write(`  ${c.id.padEnd(34)} ${wrong.length === 0 ? "ok" : "WRONG: " + show(wrong)}${outcome.escalated ? "  [escalated]" : ""}\n`);
    if (outcome.escalated && firstPassWrong?.length) process.stdout.write(`  ${pad} first pass wrong: ${show(firstPassWrong)}\n`);
    for (const k of outcome.calls) {
      if (k.responseModel !== null && k.responseModel !== k.model) process.stdout.write(`  ${pad} NOTE: asked for ${k.model}, answered by ${k.responseModel}\n`);
    }
    if (outcome.escalated) process.stdout.write(`  ${pad} replies: ${outcome.calls.map((k) => `${k.responseModel ?? "no reply"} stop=${k.stopReason ?? "-"} in ${k.usage.inputTokens} / out ${k.usage.outputTokens}`).join(" | ")}\n`);
  }
  return { results, abortedBy };
}

/** Our own AI errors have safe messages; anything else is named by type only. */
function safeReason(err: unknown): string {
  if (err instanceof AiTransientError || err instanceof AiRequestError || err instanceof AiConfigError) return err.message;
  return err instanceof Error ? `unexpected ${err.name}` : "unexpected error";
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

function printReport(s: RunSummary, mode: string, subset: string, abortedBy: string | null, capUsd: number | null) {
  const line = "-".repeat(78);
  console.log(`\n${line}\nExtraction eval: ${mode}, ${subset}. Prompt ${PROMPT_VERSION}. Prices as of ${PRICES_AS_OF} (check against Anthropic's pricing page).\n${line}`);
  if (abortedBy) console.log(`RUN STOPPED: ${abortedBy}\n`);
  console.log(`Cases: ${s.cases.total} (scored ${s.cases.scored}, skipped ${s.cases.skipped}, not run ${s.cases.aborted})`);
  console.log(`Fields correct: ${s.fieldsCorrect} of ${s.fieldsTotal} = ${pct(s.fieldAccuracy)}   (target 95%, gate 90%)`);
  console.log(`Cases with every field correct: ${s.casesFullyCorrect} of ${s.cases.scored}.  Document type correct: ${pct(s.docTypeAccuracy)}`);
  console.log("\nPer field (correct / total):");
  for (const f of FIELDS) {
    const t = s.byField[f];
    if (t) console.log(`  ${f.padEnd(18)} ${String(t.correct).padStart(4)} / ${String(t.total).padEnd(4)} ${pct(t.correct / t.total)}`);
  }
  console.log(`\nEscalation to Sonnet 5.5: ${s.escalation.count} of ${s.cases.scored} invoices = ${pct(s.escalation.rate)}`);
  const kinds = Object.entries(s.escalation.firstPassProblemKinds).map(([k, v]) => `${k} x${v}`).join(", ");
  if (kinds) console.log(`  First-pass problems that caused it: ${kinds}`);
  console.log("\nCost by model (measured from the API's token counts):");
  for (const m of s.cost.byModel) {
    console.log(`  ${m.label.padEnd(11)} ${String(m.calls).padStart(3)} calls on ${String(m.invoices).padStart(3)} invoices  in ${m.inputTokens} / out ${m.outputTokens} tokens  $${m.costUsd.toFixed(4)} = ${m.costPence.toFixed(3)}p  (${m.meanPencePerCall.toFixed(3)}p per call${m.estimatedCalls ? `, ${m.estimatedCalls} with no reply counted at worst-case cost` : ""}, latency p50 ${m.latencyP50Ms}ms p95 ${m.latencyP95Ms}ms)`);
  }
  console.log(`  Total: $${s.cost.totalUsd.toFixed(4)} = ${s.cost.totalPence.toFixed(3)}p.  Mean cost per invoice: ${s.cost.meanPencePerInvoice.toFixed(3)}p (target: well under 5p)`);
  if (capUsd !== null) console.log(`  Spending limit for this run: $${capUsd.toFixed(2)}`);
  if (s.injection.length) {
    console.log("\nPrompt-injection cases (transcribed faithfully, nothing extra in the output):");
    for (const i of s.injection) console.log(`  ${i.passed ? "PASS" : "FAIL"}  ${i.id}`);
  }
  console.log(line);
}

async function main() {
  const { values } = parseArgs({
    options: { live: { type: "boolean" }, subset: { type: "string", default: "smoke" }, preflight: { type: "boolean" }, "cap-usd": { type: "string" }, concurrency: { type: "string" } },
  });

  if (values.preflight) {
    console.log("Live settings for eval:live (names only, never values):");
    const { AI_PROVIDER_is_live: appLive, AI_TENANT_SPEND_CAP_USD: tenantCap, ...needed } = liveReadiness();
    for (const [name, ok] of Object.entries(needed)) console.log(`  ${ok ? "set    " : "MISSING"}  ${name}`);
    console.log("For the running app only (eval:live does not use these):");
    console.log(`  ${appLive ? "live   " : "not live"}  AI_PROVIDER ${appLive ? "(the app calls the model)" : "(the app stays in fixture mode)"}`);
    console.log(`  ${tenantCap ? "set    " : "not set"}  AI_TENANT_SPEND_CAP_USD`);
    return;
  }

  const cases = JSON.parse(readFileSync(join(here, "cases.json"), "utf8")) as Case[];
  const subset = values.subset ?? "smoke";
  const selected = subset === "all" ? cases : cases.filter((c) => (subset === "smoke" ? SMOKE_IDS : subset.split(",")).includes(c.id));
  if (selected.length === 0) throw new Error(`No cases match --subset ${subset}`);

  let provider: ExtractionProvider;
  let guard: SpendGuard;
  let rate = usdGbpRate();
  let capUsd: number | null = null;
  const mode = values.live ? "LIVE" : "fixture";
  if (values.live) {
    const cfg = liveConfig(); // fails closed, naming the variable to fix
    const lowered = values["cap-usd"] ? Number(values["cap-usd"]) : cfg.capUsd;
    capUsd = Number.isFinite(lowered) && lowered > 0 ? Math.min(lowered, cfg.capUsd) : cfg.capUsd;
    provider = createAnthropicProvider(cfg.apiKey);
    guard = new RunSpendGuard(capUsd);
    rate = cfg.usdGbpRate;
    console.log(`LIVE run on ${selected.length} cases. Spending limit $${capUsd.toFixed(2)}. Cases are processed one at a time so the limit is strict.`);
  } else {
    provider = createFixtureProvider(() => loadFixtureIndex(join(here, "fixtures", "index.json")));
    guard = new NoSpendGuard();
    console.log(`Fixture run on ${selected.length} cases (no model is called, nothing is spent).`);
  }

  const { results, abortedBy } = await runCases(selected, provider, guard, () => new Date("2026-12-01T12:00:00Z"));
  const summary = summarise(results, rate);
  printReport(summary, mode, subset, abortedBy, capUsd);

  mkdirSync(join(here, "reports"), { recursive: true });
  const file = join(here, "reports", `${new Date().toISOString().replace(/[:.]/g, "-")}-${mode}-${subset.slice(0, 30)}.json`);
  writeFileSync(file, JSON.stringify({ mode, subset, promptVersion: PROMPT_VERSION, pricesAsOf: PRICES_AS_OF, abortedBy, summary, results }, null, 2));
  console.log(`Report written to ${file.replace(resolve(here, ".."), ".")}`);
  if (abortedBy) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
