import { useSyncExternalStore } from "react";
import type { MachineInfo } from "../slicer/types";
import type { Installed } from "./types";
import { usePlugins } from "./usePlugins";

const KEY = "brixell.plugins.sendTo";
const listeners = new Set<() => void>();
/** Kept here too, for when the webview has no storage. */
let chosen: string | null = null;
try {
  chosen = localStorage.getItem(KEY);
} catch {
  /* starts with the printer's own way */
}

/** Sends the next prints through this plugin, or `null` for the printer's own way. */
export function setSendTo(id: string | null) {
  chosen = id;
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    /* lasts until the app closes */
  }
  for (const l of listeners) l();
}

/** The plugin prints go through now, if any. */
export const sendTo = () => chosen;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** The plugins that can take a plate sliced for this printer, and the one in use. */
export function useSendTo(machine: Pick<MachineInfo, "gcode3mf"> | undefined): { choices: Installed[]; plugin: Installed | undefined } {
  const id = useSyncExternalStore(subscribe, sendTo);
  const choices = (usePlugins().plugins ?? []).filter((p) => {
    const printer = p.manifest.contributes.printer;
    return p.enabled && printer && (printer.jobFormat !== "gcode.3mf" || machine?.gcode3mf);
  });
  return { choices, plugin: choices.find((p) => p.manifest.id === id) };
}
