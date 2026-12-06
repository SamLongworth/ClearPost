export type Kpi = { label: string; value: string; note: string };

/** One bordered container, equal cells separated by 1px dividers. Lead with money. */
export function KpiStrip({ items, columns = 4, label }: { items: Kpi[]; columns?: 2 | 4; label?: string }) {
  return (
    <dl aria-label={label} className={`m-0 grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-line bg-line ${columns === 4 ? "lg:grid-cols-4" : ""}`}>
      {items.map((k) => (
        <div key={k.label} className="bg-surface px-4 py-3">
          <dt className="text-[12px] font-medium text-muted">{k.label}</dt>
          <dd className="m-0 mt-1 text-[20px] font-semibold tracking-[-0.02em]">{k.value}</dd>
          <dd className="m-0 mt-0.5 text-[12px] text-muted">{k.note}</dd>
        </div>
      ))}
    </dl>
  );
}
