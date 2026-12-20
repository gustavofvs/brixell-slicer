import { useSyncExternalStore } from "react";

/** Visual style of the filament spool renders in the printer workbench. */
export type SpoolStyle = "perforated" | "classic";

const KEY = "brixell.spoolStyle";
const listeners = new Set<() => void>();

export function getSpoolStyle(): SpoolStyle {
  try {
    const v = localStorage.getItem(KEY);
    return v === "classic" ? "classic" : "perforated";
  } catch {
    return "perforated";
  }
}

export function setSpoolStyle(style: SpoolStyle) {
  try {
    if (style === "perforated") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, style);
  } catch {
    // Private mode or blocked storage: keep change for this session only.
  }
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Current spool style preference; re-renders whenever it changes. */
export function useSpoolStyle() {
  const style = useSyncExternalStore(subscribe, getSpoolStyle, () => "perforated" as const);
  return { style, setStyle: setSpoolStyle };
}
