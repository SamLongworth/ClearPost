"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/*
  The ticker under the benefit tiles (docs/LANDING_REDESIGN.md section 4): short facts, each one backed in
  docs/landing-claims.md. The server renders the list once, as one clipped line (the stylesheet wraps it instead for
  reduced motion and for browsers without JavaScript, which see it still). After hydration, and only without a
  reduced-motion preference, the list is doubled (the copy hidden from screen readers) and moves right to left at
  about 30 px a second, looping without a visible join. It pauses while the pointer is over it or keyboard focus is
  inside it, and the Pause button stops it until pressed again.
*/

const SPEED = 30; // px per second

const noSubscribe = () => () => undefined;
function subscribeReducedMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export function Ticker({ items }: { items: string[] }) {
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const reduced = useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => true);
  const moving = hydrated && !reduced;
  const [paused, setPaused] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const [duration, setDuration] = useState<number | null>(null);

  useEffect(() => {
    if (!moving || !track.current) return;
    const el = track.current;
    const measure = () => setDuration(el.scrollWidth / 2 / SPEED);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [moving]);

  const list = (copy: boolean) => (
    <ul className="mk-ticker-list" aria-hidden={copy ? true : undefined}>
      {items.map((t) => (
        <li key={t}>{t}</li>
      ))}
    </ul>
  );

  return (
    <section className="mk-ticker" aria-label="Facts about Clearpost" data-moving={moving ? "true" : "false"} data-paused={paused ? "true" : "false"}>
      <div className="mk-container mk-ticker-row">
        <div className="mk-ticker-window">
          <div ref={track} className="mk-ticker-track" style={moving && duration ? { animationDuration: `${duration}s` } : undefined}>
            {list(false)}
            {moving && list(true)}
          </div>
        </div>
        {moving && (
          <button type="button" className="mk-ticker-pause" onClick={() => setPaused((p) => !p)}>
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </div>
    </section>
  );
}
