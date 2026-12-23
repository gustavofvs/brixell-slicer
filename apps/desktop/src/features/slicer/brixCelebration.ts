import { useEffect, useState } from "react";
import { t } from "@/i18n/pt-BR";
import { getCelebrationPrefs } from "@/lib/celebrationPrefs";
import { helps } from "@/lib/helpPrefs";
import { shakeAppWindow } from "@/lib/windowShake";

export interface BrixCelebrationEvent {
  seq: number;
  title?: string;
  cheer: string;
}

const DURATION_MS = 1800;
const SHAKE_DELAY_MS = 120;

let nextSeq = 0;
let current: BrixCelebrationEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Triggers a one-shot Astro Bot–style Brix mascot celebration when models land on the plate. */
export function triggerBrixCelebration(title?: string) {
  const prefs = getCelebrationPrefs();
  if (!prefs.celebrationEnabled || !helps("mascot")) return;

  const cheers = t.assistant.celebrations;
  const seq = ++nextSeq;
  const cheer = cheers[(seq - 1) % cheers.length] ?? t.assistant.addedToPlate;
  current = { seq, title, cheer };
  notify();

  if (prefs.windowShakeEnabled && typeof window !== "undefined") {
    window.setTimeout(() => {
      if (current?.seq === seq) void shakeAppWindow();
    }, SHAKE_DELAY_MS);
  }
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
