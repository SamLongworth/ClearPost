import type { ReactNode } from "react";

export type ChipTone = "ready" | "review" | "flagged" | "neutral";

const tones: Record<ChipTone, string> = {
  ready: "bg-ready-bg text-ready-fg",
  review: "bg-review-bg text-review-fg",
  flagged: "bg-flagged-bg text-flagged-fg",
  neutral: "bg-divider text-ink-secondary",
};

/** Status chip. It always carries text; colour never stands alone. */
export function Chip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-chip px-2 py-0.5 text-[12px] font-medium ${tones[tone]}`}>{children}</span>
  );
}
