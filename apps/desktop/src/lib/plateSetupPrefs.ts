import { useSyncExternalStore } from "react";

/** Whether a project with several plates offers print settings of its own to each one. On unless turned off. */
const KEY = "brixell.plateSetup";
const listeners = new Set<() => void>();

function offered(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setPlateSetupOffered(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // Storage blocked: nothing to remember it with.
  }
  for (const listener of listeners) listener();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const usePlateSetupOffered = (): boolean => useSyncExternalStore(subscribe, offered, () => true);
