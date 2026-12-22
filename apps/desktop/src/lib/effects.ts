import { useSyncExternalStore } from "react";

/**
 * How much the app spends on looks. "full" is real liquid glass, moving light and
 * soft reveals; "light" keeps the same layout and shadows but drops what is redrawn
 * every frame, for computers that need the graphics card for the plate.
 */
export type EffectsPreference = "auto" | "full" | "light";
export type EffectsLevel = "full" | "light";

const KEY = "brixell.effects";
const listeners = new Set<() => void>();

export function getEffectsPreference(): EffectsPreference {
  try {
    const v = localStorage.getItem(KEY);
    return v === "full" || v === "light" ? v : "auto";
  } catch {
    return "auto";
  }
}

/** Few cores, little memory, or a system that asks for less transparency. */
export function weakComputer(nav: { hardwareConcurrency?: number; deviceMemory?: number } = navigator): boolean {
  return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) < 4;
}

export function resolveEffects(pref: EffectsPreference = getEffectsPreference()): EffectsLevel {
  if (pref !== "auto") return pref;
  if (typeof window === "undefined") return "light";
  if (window.matchMedia?.("(prefers-reduced-transparency: reduce)").matches) return "light";
  return weakComputer() ? "light" : "full";
}

/** Bending the backdrop needs url() in backdrop-filter, which only Chromium (WebView2) draws; WebKit gets the lit rim. */
export function canRefract(): boolean {
  return typeof navigator !== "undefined" && /Chrome\/\d+/.test(navigator.userAgent);
}

export function applyEffects() {
  document.documentElement.dataset.fx = resolveEffects();
  for (const l of listeners) l();
}

export function setEffectsPreference(pref: EffectsPreference) {
  try {
    if (pref === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // Storage full or blocked: the choice still holds until the app closes.
  }
  applyEffects();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useEffects() {
  const preference = useSyncExternalStore(subscribe, getEffectsPreference, () => "auto" as const);
  const level = useSyncExternalStore(subscribe, () => resolveEffects(), () => "light" as const);
  return { preference, level, setPreference: setEffectsPreference };
}
