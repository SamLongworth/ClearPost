// One "Pause animations" switch for the marketing page (the features illustrations and the ticker). A tiny store
// both client components read with useSyncExternalStore; nothing is saved between visits.
let paused = false;
const listeners = new Set<() => void>();

export const motion = {
  paused: () => paused,
  set(next: boolean) {
    paused = next;
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};
