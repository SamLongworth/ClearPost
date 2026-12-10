import type { ReactNode } from "react";

export function Panel({
  label,
  className = "",
  children,
}: {
  /** Accessible name for the region. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={`rounded-panel border border-line bg-surface ${className}`}>
      {children}
    </section>
  );
}

export function PanelHeader({ children }: { children: ReactNode }) {
  return <h2 className="m-0 border-b border-line px-4 py-3 text-[13px] font-semibold">{children}</h2>;
}
