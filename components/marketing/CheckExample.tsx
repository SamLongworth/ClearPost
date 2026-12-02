import type { MarketingCheck } from "@/lib/marketing/checks";

/** A worked example for one check: real text on a light card, with a status square in the product's colours. */
export function CheckExample({ check }: { check: MarketingCheck }) {
  return (
    <div className="mk-example" role="group" aria-label={`Example: ${check.title}`}>
      {check.example.map((line) => (
        <p key={line} className="mk-example-line">
          {line}
        </p>
      ))}
      <p className="mk-example-status">
        <span className={`mk-square mk-square-${check.exampleStatus.tone}`} aria-hidden="true" />
        {check.exampleStatus.label}
      </p>
    </div>
  );
}
