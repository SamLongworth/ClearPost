import type { ChipTone } from "./Chip";

export type Figure = {
  label: string;
  value: number;
  /** One muted line under the label, such as the money amount. */
  note?: string;
  /** Only for meaning: the flagged count uses the flagged colour; everything else is ink. */
  tone?: Extract<ChipTone, "flagged">;
};

/**
 * Four large counts in one bordered strip (40px figures, small labels beneath), separated by 1px dividers.
 * Two columns on a phone, four from 640px.
 */
export function FigureStrip({ items, label }: { items: Figure[]; label: string }) {
  return (
    <dl aria-label={label} className="m-0 grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-line bg-line sm:grid-cols-4">
      {items.map((f) => (
        // The term comes first in the markup (valid <dl>); CSS order shows the figure on top.
        <div key={f.label} className="flex flex-col bg-surface px-5 py-4">
          <dt className="order-2 mt-2 text-[12px] font-medium text-ink-secondary">{f.label}</dt>
          <dd className={`order-1 m-0 text-(length:--text-figure) font-semibold leading-none tracking-[-0.025em] tabular-nums ${f.tone === "flagged" ? "text-flagged-fg" : "text-ink"}`}>
            {f.value.toLocaleString("en-GB")}
          </dd>
          {f.note ? <dd className="order-3 m-0 mt-0.5 text-[12px] tabular-nums text-muted">{f.note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}
