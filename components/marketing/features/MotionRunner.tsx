"use client";

import { useEffect } from "react";
import { motion } from "@/lib/marketing/motion";

/*
  Plays the features illustrations (docs/LANDING_PAGE_SPEC.md section 6): reads each element's keyframes (data-kf,
  milliseconds in its tile's loop) and plays them with the Web Animations API, ease-out, looping. A tile runs only
  while at least half of it is in view and the page's "Pause animations" is off. Each tile starts at its own offset
  so they never move together. With a reduced-motion preference nothing is played: the markup is the finished state.
*/
export function MotionRunner() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tiles = [...document.querySelectorAll<HTMLElement>("[data-motion-tile]")].map((tile) => {
      const L = Number(tile.dataset.loop);
      const anims = [...tile.querySelectorAll<HTMLElement>("[data-kf]")].map((el) => {
        const frames = (JSON.parse(el.dataset.kf!) as [number, Keyframe][]).map(([t, p]) => ({ ...p, offset: t / L, easing: "ease-out" }));
        const a = el.animate(frames, { duration: L, iterations: Infinity });
        a.currentTime = Number(tile.dataset.offset);
        a.pause();
        return a;
      });
      return { tile, anims, inView: false };
    });
    const sync = () => {
      for (const t of tiles) {
        const run = t.inView && !motion.paused();
        for (const a of t.anims) {
          if (run) a.play();
          else a.pause();
        }
      }
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const t = tiles.find((x) => x.tile === e.target);
          if (t) t.inView = e.intersectionRatio >= 0.5;
        }
        sync();
      },
      { threshold: [0, 0.5, 1] },
    );
    for (const t of tiles) io.observe(t.tile);
    const unsubscribe = motion.subscribe(sync);
    return () => {
      io.disconnect();
      unsubscribe();
      for (const t of tiles) for (const a of t.anims) a.cancel();
    };
  }, []);
  return null;
}
