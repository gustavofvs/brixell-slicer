import { useEffect, useState } from "react";

export interface BrixCelebrationEvent {
  seq: number;
  title?: string;
}

const DURATION_MS = 920;

let nextSeq = 0;
let current: BrixCelebrationEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Triggers a one-shot joyful Brix mascot celebration when models land on the plate. */
export function triggerBrixCelebration(title?: string) {
  current = { seq: ++nextSeq, title };
  notify();
}

export function useBrixCelebration(): BrixCelebrationEvent | null {
  const [event, setEvent] = useState<BrixCelebrationEvent | null>(current);

  useEffect(() => {
    const sync = () => setEvent(current);
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  useEffect(() => {
    if (!event) return;
    const seq = event.seq;
    const timer = window.setTimeout(() => {
      if (current?.seq === seq) {
        current = null;
        notify();
      }
    }, DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [event]);

  return event;
}
