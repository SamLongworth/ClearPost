// Keyframes for the features illustrations, written into the server HTML (data-kf) and played by MotionRunner with
// the Web Animations API. Times are in milliseconds within one loop of L; only opacity and transform are animated.
// The element's own CSS is the finished state, which is what reduced motion and no JavaScript show.

export type Props = { opacity?: number; transform?: string };
export type Frame = [number, Props];

export const FADE = 600; // the whole illustration fades out over this
export const HOLD = 2500; // the finished state holds this long before fading

/** Serialised frames for data-kf. */
export const kf = (frames: Frame[]) => JSON.stringify(frames);

/** Hidden until `at`, in over `dur` (from `from`), visible until `out`, then faded out by out + FADE. */
export function appear(L: number, at: number, out: number, { dur = 350, from = "translateY(6px)" }: { dur?: number; from?: string } = {}): string {
  const still = from.startsWith("scale") ? "scale(1)" : from.startsWith("translateX") ? "translateX(0px)" : "translateY(0px)";
  return kf([
    [0, { opacity: 0, transform: from }],
    [at, { opacity: 0, transform: from }],
    [at + dur, { opacity: 1, transform: still }],
    [out, { opacity: 1, transform: still }],
    [out + FADE, { opacity: 0, transform: still }],
    [L, { opacity: 0, transform: from }],
  ]);
}

/** A typed character: appears at `at` (instantly), disappears at `gone` (instantly, for backspacing) or fades at `out`. */
export function letter(L: number, at: number, end: { gone?: number; out?: number }): string {
  const frames: Frame[] = [
    [0, { opacity: 0 }],
    [at, { opacity: 0 }],
    [at + 40, { opacity: 1 }],
  ];
  if (end.gone !== undefined) frames.push([end.gone, { opacity: 1 }], [end.gone + 40, { opacity: 0 }]);
  else if (end.out !== undefined) frames.push([end.out, { opacity: 1 }], [end.out + FADE, { opacity: 0 }]);
  frames.push([L, { opacity: 0 }]);
  return kf(frames);
}

/** A brief press: scale down and back at `at`. */
export function press(L: number, at: number): string {
  return kf([
    [0, { transform: "scale(1)" }],
    [at, { transform: "scale(1)" }],
    [at + 80, { transform: "scale(0.95)" }],
    [at + 200, { transform: "scale(1)" }],
    [L, { transform: "scale(1)" }],
  ]);
}

/** Draws a line (scaleX or scaleY from 0 to 1) from `at` over `dur`, visible until `out`. */
export function draw(L: number, at: number, out: number, axis: "X" | "Y", dur = 400): string {
  const zero = `scale${axis}(0)`;
  const one = `scale${axis}(1)`;
  return kf([
    [0, { opacity: 1, transform: zero }],
    [at, { opacity: 1, transform: zero }],
    [at + dur, { opacity: 1, transform: one }],
    [out, { opacity: 1, transform: one }],
    [out + FADE, { opacity: 0, transform: one }],
    [L, { opacity: 0, transform: zero }],
  ]);
}

/** Visible only during the given [from, to) intervals, switching instantly (a typing caret). */
export function during(L: number, intervals: [number, number][]): string {
  const visibleAt = (t: number) => intervals.some(([a, b]) => t >= a && t < b);
  const frames: Frame[] = [[0, { opacity: visibleAt(0) ? 1 : 0 }]];
  for (const [a, b] of intervals) {
    if (a > 0) frames.push([a - 1, { opacity: 0 }], [a, { opacity: 1 }]);
    if (b < L) frames.push([b - 1, { opacity: 1 }], [b, { opacity: 0 }]);
  }
  frames.push([L, { opacity: visibleAt(0) ? 1 : 0 }]);
  return kf(frames.sort((x, y) => x[0] - y[0]));
}
