import type { ReactNode } from "react";

/** A full-bordered message panel (no left-border accent). Error notices are announced. */
export function Notice({ tone, children }: { tone: "ok" | "error" | "info"; children: ReactNode }) {
  const tones = {
    ok: "bg-ready-bg text-ready-fg",
    error: "bg-flagged-bg text-flagged-fg",
    info: "bg-accent-tint text-ink-secondary",
  };
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-panel border border-line px-3.5 py-3 ${tones[tone]}`}>
      {children}
    </div>
  );
}
