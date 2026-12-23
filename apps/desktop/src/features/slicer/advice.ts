import { pluginHost } from "../plugins/runtime/host";
import { effectiveValues, type SlicerState } from "./state";
import type { SettingValue } from "./types";

/** The official plugin that prints without supports is on. */
export function supportlessOn(): boolean {
  return (pluginHost.snapshot().plugins ?? []).some((p) => p.official && p.enabled && p.manifest.id === "supportless" && p.modes.includes("supportless"));
}

/**
 * The settings Brix gives advice on. Print modes only change them when the
 * plate is sliced, so without this he would ask for the supports they replace.
 */
export function adviceValues(state: SlicerState): Record<string, SettingValue> {
  const values = effectiveValues(state);
  return supportlessOn() ? { ...values, brixell_supportless: true, enable_support: false } : values;
}
