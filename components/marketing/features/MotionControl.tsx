"use client";

import { useSyncExternalStore } from "react";
import { motion } from "@/lib/marketing/motion";

const noop = () => () => undefined;
function subscribeReduced(cb: () => void) {
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** The one control for every animation on the page (the illustrations and the ticker). Only when something moves. */
export function MotionControl() {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const reduced = useSyncExternalStore(subscribeReduced, () => matchMedia("(prefers-reduced-motion: reduce)").matches, () => true);
  const paused = useSyncExternalStore(motion.subscribe, motion.paused, () => false);
  if (!hydrated || reduced) return null;
  return (
    <button type="button" className="mk-motion-control" onClick={() => motion.set(!paused)}>
      {paused ? "Play animations" : "Pause animations"}
    </button>
  );
}
