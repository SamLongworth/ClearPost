import { ButtonLink } from "@/components/ui/Button";
import { Chip } from "@/components/ui/Chip";
import type { OnboardingStep } from "./checklist";

/** Getting started: the steps to a working setup, with what is done and a link for what is not. */
export function OnboardingChecklist({ steps }: { steps: OnboardingStep[] }) {
  const done = steps.filter((s) => s.done).length;
  return (
    <section aria-label="Getting started" className="rounded-panel border border-line bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="m-0 text-[13px] font-semibold">Getting started</h2>
        <span className="text-[12px] tabular-nums text-muted" data-testid="onboarding-progress">
          {done} of {steps.length} done
        </span>
      </div>
      <ol className="m-0 list-none p-0">
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-wrap items-center gap-3 border-t border-divider px-4 py-3 first:border-t-0" data-step={s.key} data-done={s.done}>
            <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-control text-[12px] font-semibold tabular-nums ${s.done ? "bg-ready-bg text-ready-fg" : "bg-divider text-ink-secondary"}`}>
              {s.done ? "✓" : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{s.title}</div>
              <div className="mt-0.5 text-[12px] leading-normal text-muted">{s.detail}</div>
            </div>
            {s.done ? (
              <Chip tone="ready">Done</Chip>
            ) : (
              <ButtonLink href={s.href} size="sm" className="px-3">
                {s.action}
              </ButtonLink>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
