import { useSyncExternalStore } from "react";

/** What the user picked in Ajustes or the launcher. */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const KEY = "brixell.theme";
const listeners = new Set<() => void>();
const media = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export function getThemePreference(): ThemePreference {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(pref: ThemePreference = getThemePreference()): ResolvedTheme {
  if (pref !== "system") return pref;
  return media?.matches ? "dark" : "light";
}

/** Puts the "dark" class on <html> (or takes it off). */
export function applyTheme() {
  const resolved = resolveTheme();
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  for (const l of listeners) l();
}

export function setThemePreference(pref: ThemePreference) {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // Private mode or full storage: the theme still changes for this session.
  }
  applyTheme();
}

media?.addEventListener?.("change", () => {
  if (getThemePreference() === "system") applyTheme();
});

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The user's choice and the theme in use right now; re-renders when either changes. */
export function useTheme() {
  const preference = useSyncExternalStore(subscribe, getThemePreference, () => "system" as const);
  const resolved = useSyncExternalStore(subscribe, () => resolveTheme(), () => "dark" as const);
  return { preference, resolved, setPreference: setThemePreference };
}
