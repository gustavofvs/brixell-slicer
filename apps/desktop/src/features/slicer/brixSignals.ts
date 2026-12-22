import type { BrixGesture } from "./brixMotion";

/** One-off reactions for the Brix on the plate, sent by whoever sees something happen. */
const listeners = new Set<(gesture: BrixGesture) => void>();

export function signalBrix(gesture: BrixGesture): void {
  for (const listener of listeners) listener(gesture);
}

export function onBrixSignal(listener: (gesture: BrixGesture) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
