import type { ReactNode } from "react";

/** A plain message screen inside the app frame: not found, something went wrong. Flat, on the design tokens. */
export function StatusScreen({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-8 py-10">
      <h1 className="m-0 text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
      <div className="max-w-[640px] leading-normal text-ink-secondary">{children}</div>
      {actions ? <div className="mt-2 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
