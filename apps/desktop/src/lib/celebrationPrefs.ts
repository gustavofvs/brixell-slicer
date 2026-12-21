import { useSyncExternalStore } from "react";

/** Preferences for Brix's playful celebration animation and native window shake. */
export interface CelebrationPrefs {
  celebrationEnabled: boolean;
  windowShakeEnabled: boolean;
}

const CELEBRATION_KEY = "brixell.brixCelebration";
const SHAKE_KEY = "brixell.brixWindowShake";
const listeners = new Set<() => void>();

let cached: CelebrationPrefs | null = null;

function readBool(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
}

export function getCelebrationPrefs(): CelebrationPrefs {
  const celebrationEnabled = readBool(CELEBRATION_KEY);
  const windowShakeEnabled = readBool(SHAKE_KEY);
  if (
    cached &&
    cached.celebrationEnabled === celebrationEnabled &&
    cached.windowShakeEnabled === windowShakeEnabled
  ) {
    return cached;
  }
  cached = { celebrationEnabled, windowShakeEnabled };
  return cached;
}

function writeBool(key: string, enabled: boolean) {
  try {
    if (enabled) localStorage.removeItem(key);
    else localStorage.setItem(key, "off");
  } catch {
    // Private mode or blocked storage: keep change for this session only.
  }
  cached = null;
  for (const listener of listeners) listener();
}

export function setBrixCelebrationEnabled(enabled: boolean) {
  writeBool(CELEBRATION_KEY, enabled);
}

export function setBrixWindowShakeEnabled(enabled: boolean) {
  writeBool(SHAKE_KEY, enabled);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const SERVER_SNAPSHOT: CelebrationPrefs = {
  celebrationEnabled: true,
  windowShakeEnabled: true,
};

/** Current Brix celebration preferences; re-renders whenever either toggle changes. */
export function useCelebrationPrefs() {
  const prefs = useSyncExternalStore(subscribe, getCelebrationPrefs, () => SERVER_SNAPSHOT);
  return {
    ...prefs,
    setCelebrationEnabled: setBrixCelebrationEnabled,
    setWindowShakeEnabled: setBrixWindowShakeEnabled,
  };
}
