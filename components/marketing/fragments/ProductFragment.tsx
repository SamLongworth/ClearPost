import type { ReactNode } from "react";

/*
  A piece of the real app, rendered with fixture data inside the marketing page (docs/LANDING_REDESIGN.md section 3).
  It is decoration: inert (no focus, no clicks) and hidden from screen readers, with a text description beside it.

  The app's layout responds to the browser window (its Tailwind breakpoints), not to this box, so each view names the
  window widths it is for and what to render there. A view lays its content out at `width` CSS pixels (or the box's
  own width), magnifies it by `scale` with CSS zoom (live text, re-laid out, so it stays sharp at any density) and,
  with `height`, clips it there: whatever does not fit bleeds off the right or bottom edge, never the top or left.
  The scale is at least 14 divided by the smallest text in the crop, so nothing reads smaller than 14 px.
*/

export type Breakpoint = "phone" | "tablet" | "desktop" | "wide"; // <640, 640 to 1023, 1024 to 1279, 1280 and up

export type FragmentView = {
  at: Breakpoint[];
  /** Layout width of the app content in CSS pixels, before scaling. Omitted: the box's own width. */
  width?: number;
  /** Visible height as displayed, in CSS pixels; choose it so the cut falls between rows. Omitted: all of it. */
  height?: number;
  scale: number;
  /** A fixed-width view narrower than its box sits in the box's centre. */
  centre?: boolean;
  content: ReactNode;
};

/** The smallest scale that shows text of `smallest` px at 14 px or more. */
export const scaleFor = (smallest: number) => Math.max(1, Math.ceil((14 / smallest) * 1000) / 1000);

export function ProductFragment({ views }: { views: FragmentView[] }) {
  return (
    <>
      {views.map((v, i) => (
        <div key={i} className={`mk-frag-view ${v.at.map((b) => `mk-at-${b}`).join(" ")}${v.centre ? " mk-frag-centre" : ""}`} style={v.height ? { height: v.height } : undefined} aria-hidden="true" inert>
          <div className="mk-frag" data-scale={v.scale} style={{ zoom: v.scale, width: v.width }}>
            {v.content}
          </div>
        </div>
      ))}
    </>
  );
}

/** The "Sample data" label for a fragment whose crop does not include the app's own. */
export function SampleLabel() {
  return <span className="mk-sample">Sample data</span>;
}
