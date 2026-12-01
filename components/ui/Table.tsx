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
  className = "",
  ...rest
}: ThHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <th
      scope="col"
      className={`border-b border-line bg-surface-subtle px-2.5 py-2.5 text-[12px] font-medium text-muted ${
        numeric ? "text-right" : "text-left"
      } ${className}`}
      {...rest}
    />
  );
}

export function Td({
  numeric,
  mono,
  className = "",
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; mono?: boolean }) {
  return (
    <td
      className={`h-(--h-row) border-b border-divider px-2.5 ${numeric ? "text-right" : ""} ${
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
