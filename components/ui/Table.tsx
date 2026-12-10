import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";

/*
  Presentational table primitives built to the review-queue spec (44px rows, hairline
  dividers, right-aligned tabular numerals). TanStack Table is wired in on top of
  these when the review queue is built (Week 1, Day 5).
*/

export function TableScroll({ children }: { children: ReactNode }) {
  // Wide tables scroll horizontally inside their panel.
  return <div className="overflow-x-auto">{children}</div>;
}

export function Table({ children, minWidth }: { children: ReactNode; minWidth?: number }) {
  return (
    <table className="w-full border-collapse text-[13px]" style={minWidth ? { minWidth } : undefined}>
      {children}
    </table>
  );
}

export function Th({
  numeric,
  tone = "light",
  className = "",
  ...rest
}: ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; tone?: "light" | "dark" }) {
  // "dark": the review queue's header row, white on the frame colour (#14181F).
  const toneClass = tone === "dark" ? "border-frame bg-frame text-on-frame" : "border-line bg-surface-subtle text-muted";
  return (
    <th
      scope="col"
      className={`border-b px-2.5 py-2.5 text-[12px] font-medium ${toneClass} ${numeric ? "text-right" : "text-left"} ${className}`}
      {...rest}
    />
  );
}

export function Td({
  numeric,
  mono,
  comfortable,
  className = "",
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; mono?: boolean; comfortable?: boolean }) {
  return (
    <td
      className={`${comfortable ? "h-(--h-row-comfortable)" : "h-(--h-row)"} border-b border-divider px-2.5 ${numeric ? "text-right" : ""} ${
        mono ? "font-mono text-[12px] text-ink-secondary" : ""
      } ${className}`}
      {...rest}
    />
  );
}

/** Totals row cell: subtle surface, stronger top rule. */
export function TotalTd({ numeric, className = "", ...rest }: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <td
      className={`border-t border-line-strong bg-surface-subtle px-2.5 py-3 font-semibold ${
        numeric ? "text-right" : ""
      } ${className}`}
      {...rest}
    />
  );
}
