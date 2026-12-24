import { useSyncExternalStore } from "react";

/**
 * What Brix does on his own. Everything starts on; each one turns off by itself,
 * and `all` turns every one off at once without forgetting the choices.
 */
export const HELPS = ["ask", "compare", "explain", "learn", "share", "tips", "mascot"] as const;
export type Help = (typeof HELPS)[number];

/** Checks before a print. They keep the printer safe, so `all` leaves them alone. */
const CHECKS = ["filament", "bed"] as const;
export type Check = (typeof CHECKS)[number];

type Key = "all" | Help | Check;
type Stored = Record<Key, boolean>;

const KEYS: Key[] = ["all", ...HELPS, ...CHECKS];
/** The plate check had its switch in the print window before this page existed. */
const storageKey = (key: Key) => (key === "bed" ? "brixell.cloud.checkBed" : `brixell.help.${key}`);
const listeners = new Set<() => void>();

const read = (key: Key): boolean => {
  try {
    return localStorage.getItem(storageKey(key)) !== "off";
  } catch {
    return true;
  }
};

let cached: Stored | null = null;

function stored(): Stored {
  const now = Object.fromEntries(KEYS.map((key) => [key, read(key)])) as Stored;
  if (!cached || KEYS.some((key) => cached![key] !== now[key])) cached = now;
  return cached;
}

const ALL_ON = Object.fromEntries(KEYS.map((key) => [key, true])) as Stored;

export function setHelp(key: Key, on: boolean) {
  try {
    if (on) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), "off");
  } catch {
    // Storage blocked: nothing to remember it with.
  }
  for (const listener of listeners) listener();
}

/** Whether Brix may do it now: its own switch and the general one. */
export function helps(help: Help): boolean {
  const s = stored();
  return s.all && s[help];
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The switches as the person left them, for the settings page. */
export function useHelpSwitches(): Stored {
  return useSyncExternalStore(subscribe, stored, () => ALL_ON);
}

export function useHelp(help: Help): boolean {
  const s = useHelpSwitches();
  return s.all && s[help];
}
