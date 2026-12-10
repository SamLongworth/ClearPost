export type CheckResult = "pass" | "warn" | "fail";

const square: Record<CheckResult, string> = {
  pass: "bg-check-pass",
  warn: "bg-check-warn",
  fail: "bg-check-fail",
};

const label: Record<CheckResult, string> = {
  pass: "text-ink-secondary",
  warn: "text-review-fg font-medium",
  fail: "text-flagged-fg font-medium",
};

export function worstResult(results: CheckResult[]): CheckResult {
  if (results.includes("fail")) return "fail";
  if (results.includes("warn")) return "warn";
  return "pass";
}

/** One 8px square per check, then a short plain-English label that carries the meaning. */
export function CheckIndicator({ results, label: text }: { results: CheckResult[]; label: string }) {
  const worst = worstResult(results);
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {results.map((r, i) => (
          <span key={i} className={`inline-block size-2 ${square[r]}`} />
        ))}
      </span>
      <span className={`text-[12px] ${label[worst]}`}>{text}</span>
    </div>
  );
}
