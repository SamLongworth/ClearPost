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
import type { Case, World } from "./generator/types.ts";
import { createAnthropicCodingProvider, createFixtureCodingProvider, CodingInterrupted } from "../lib/ai/coding.ts";
import type { CodingProvider } from "../lib/ai/coding.ts";
import { createEvalPipeline } from "./lib/pipeline.ts";
import type { StatusResult } from "./lib/pipeline.ts";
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
  /** The checks stage (same code as the app): route, status, checks, coding and supplier match. */
  outcome?: StatusResult;
};

export type RunSummary = ReturnType<typeof summarise>;

/** Scores the checks stage against each case's expected route, status, checks, coding and supplier match. */
const matchClass = (m: string | null) => (m === "exact" || m === "normalised" ? "name" : m);
const sameMatch = (a: string | null, b: string | null) => matchClass(a) === matchClass(b);

export function scoreStages(results: CaseResult[], cases: Case[]) {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const judged = results.filter((r) => r.outcome && byId.has(r.id)).map((r) => ({ r, o: r.outcome as StatusResult, e: byId.get(r.id)!.expected }));
  const queue = judged.filter((j) => j.e.route === "queue");
  // A byte-identical copy is stopped at intake, before any checks or coding: its coding and match are not scored.
  const assessed = queue.filter((j) => j.o.checks !== null || j.e.checks === null);
  const wronglyReady = judged.filter((j) => j.o.status === "ready" && (j.e.route !== "queue" || j.e.status !== "ready")).map((j) => j.r.id);
  const missedReady = queue.filter((j) => j.e.status === "ready" && j.o.status !== "ready").map((j) => j.r.id);
  const checkNames = ["duplicate", "supplier", "totals", "bank", "sanity"] as const;
  const checks = Object.fromEntries(checkNames.map((k) => {
    const both = queue.filter((j) => j.e.checks && j.o.checks);
    return [k, { correct: both.filter((j) => j.e.checks![k] === j.o.checks![k]).length, total: both.length }];
  })) as Record<(typeof checkNames)[number], { correct: number; total: number }>;
  const coded = assessed.filter((j) => j.e.coding_source !== null);
  const nominalOk = (j: (typeof queue)[number]) => j.o.nominal === j.e.nominal || (j.o.nominal !== null && j.e.nominal_alt.includes(j.o.nominal));
  const mismatches = judged
    .filter((j) => j.o.route !== j.e.route || (j.e.route === "queue" && j.o.status !== j.e.status))
    .map((j) => ({ id: j.r.id, expected: j.e.route === "queue" ? j.e.status : j.e.route, got: j.o.route === "queue" ? j.o.status : j.o.route, label: j.o.label, checks: j.o.checks }));
  const checkMismatches = queue
    .filter((j) => j.e.checks && j.o.checks && checkNames.some((k) => j.e.checks![k] !== j.o.checks![k]))
    .map((j) => ({ id: j.r.id, diff: checkNames.filter((k) => j.e.checks![k] !== j.o.checks![k]).map((k) => `${k}: expected ${j.e.checks![k]}, got ${j.o.checks![k]}`) }));
  return {
    judged: judged.length,
    route: { correct: judged.filter((j) => j.o.route === j.e.route).length, total: judged.length },
    status: { correct: queue.filter((j) => j.o.status === j.e.status).length, total: queue.length },
    wronglyReady,
    missedReady,
    checks,
    nominal: { correct: coded.filter(nominalOk).length, total: coded.length },
    codingSource: { correct: assessed.filter((j) => j.o.codingSource === j.e.coding_source).length, total: assessed.length },
    // Exact and normalised are the same outcome (a pass on the right supplier): a template that prints the name in
    // capitals is correctly matched by normalised name, while the oracle, built from mixed-case truth, says exact.
    supplierMatch: { correct: assessed.filter((j) => sameMatch(j.o.supplierMatch, j.e.supplier_match)).length, total: assessed.length },
    mismatches,
    checkMismatches,
  };
}

export function summarise(results: CaseResult[], rate: number, cases?: Case[]) {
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
    stages: cases ? scoreStages(results, cases) : null,
  };
}

async function runCases(cases: Case[], provider: ExtractionProvider, guard: SpendGuard, now: () => Date, pipeline: ReturnType<typeof createEvalPipeline>): Promise<{ results: CaseResult[]; abortedBy: string | null }> {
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
      results.push({ ...base, status: "skipped", skipReason: `identical file to ${seen.get(hash)} (duplicate, never sent)`, outcome: pipeline.intake(c, "duplicate", seen.get(hash) ?? null) });
      continue;
    }
    seen.set(hash, c.id);
    const sniff = await sniffFile(bytes);
    if (!sniff.ok) {
      results.push({ ...base, status: "skipped", skipReason: `intake: ${sniff.message}`, outcome: pipeline.intake(c, sniff.reason, null) });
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
    let checked: StatusResult;
    try {
      checked = await pipeline.assess(c, outcome.extraction, outcome.problems.map((p) => p.kind), hash);
    } catch (err) {
      const reason = err instanceof CodingInterrupted ? err.reason : err;
      abortedBy = reason instanceof SpendCapError ? reason.message : `${c.id}: coding: ${safeReason(reason)}`;
      const spent = [...outcome.calls, ...(err instanceof CodingInterrupted && err.call ? [err.call] : [])];
      results.push({ ...base, status: "aborted", calls: spent, costUsd: spent.reduce((t, k) => t + k.costUsd, 0) });
      continue;
    }
    if (checked.codingCall) outcome.calls.push(checked.codingCall);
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
      outcome: checked,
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

function printReport(s: RunSummary, mode: string, subset: string, abortedBy: string | null, capUsd: number | null, codingMode = "fixture") {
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
  if (s.stages) {
    const st = s.stages;
    const frac = (x: { correct: number; total: number }) => `${x.correct} / ${x.total} = ${pct(x.total ? x.correct / x.total : 0)}`;
    console.log(`\nChecks and status (decided by code; coding: ${codingMode}):`);
    console.log(`  Route (queue, Other documents, ignored)  ${frac(st.route)}`);
    console.log(`  Status (ready / needs review / flagged)  ${frac(st.status)}`);
    for (const [k, v] of Object.entries(st.checks)) console.log(`  Check: ${k.padEnd(10)}                     ${frac(v)}`);
    console.log(`  Nominal code                             ${frac(st.nominal)}`);
    console.log(`  Coding source                            ${frac(st.codingSource)}`);
    console.log(`  Supplier match method                    ${frac(st.supplierMatch)}`);
    console.log(`  WRONGLY READY: ${st.wronglyReady.length}${st.wronglyReady.length ? ` (${st.wronglyReady.join(", ")})  <-- HARD FAILURE` : "  (target: zero)"}`);
    if (st.missedReady.length) console.log(`  Ready expected but not given (safe direction): ${st.missedReady.join(", ")}`);
    for (const m of st.mismatches) console.log(`  status differs: ${m.id}: expected ${m.expected}, got ${m.got} (${m.label ?? "-"})`);
    for (const m of st.checkMismatches) console.log(`  check differs: ${m.id}: ${m.diff.join("; ")}`);
  }
  if (s.injection.length) {
    console.log("\nPrompt-injection cases (transcribed faithfully, nothing extra in the output):");
    for (const i of s.injection) console.log(`  ${i.passed ? "PASS" : "FAIL"}  ${i.id}`);
  }
  console.log(line);
}

async function main() {
  const { values } = parseArgs({
    options: { live: { type: "boolean" }, "live-coding": { type: "boolean" }, subset: { type: "string", default: "smoke" }, preflight: { type: "boolean" }, "cap-usd": { type: "string" }, concurrency: { type: "string" } },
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

  // Coding: replayed from the fixture index unless --live-coding is given with --live (a separate paid call).
  const world = JSON.parse(readFileSync(join(here, "world.json"), "utf8")) as World;
  let codingProvider: CodingProvider;
  let codingMode = "fixture";
  if (values.live && values["live-coding"]) {
    codingProvider = createAnthropicCodingProvider(liveConfig().apiKey);
    codingMode = "LIVE";
  } else {
    const index = loadFixtureIndex(join(here, "fixtures", "index.json"));
    codingProvider = createFixtureCodingProvider((docKey) => (docKey ? (index[docKey]?.nominal ?? null) : null));
  }
  const pipeline = createEvalPipeline(world, { coding: codingProvider, guard });
  const { results, abortedBy } = await runCases(selected, provider, guard, () => new Date("2026-12-01T12:00:00Z"), pipeline);
  const summary = summarise(results, rate, selected);
  printReport(summary, mode, subset, abortedBy, capUsd, codingMode);

  mkdirSync(join(here, "reports"), { recursive: true });
  const file = join(here, "reports", `${new Date().toISOString().replace(/[:.]/g, "-")}-${mode}-${subset.slice(0, 30)}.json`);
  writeFileSync(file, JSON.stringify({ mode, subset, promptVersion: PROMPT_VERSION, pricesAsOf: PRICES_AS_OF, abortedBy, summary, results }, null, 2));
  console.log(`Report written to ${file.replace(resolve(here, ".."), ".")}`);
  if (abortedBy) process.exitCode = 2;
  // Zero invoices wrongly marked ready is a hard requirement (brief section 6): fail the run.
  if (summary.stages && summary.stages.wronglyReady.length > 0) process.exitCode = 3;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
