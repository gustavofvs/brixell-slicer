import { t } from "@/i18n";
import { foldText } from "@/lib/text";
import type { WorkbenchSideTab } from "./workbenchNav";

export type WorkbenchFeatureId = keyof typeof t.printer.workbench.subFeatures;

export interface WorkbenchFeature {
  id: WorkbenchFeatureId;
  tab: WorkbenchSideTab;
}

export const WORKBENCH_FEATURES: readonly WorkbenchFeature[] = [
  // Overview
  { id: "camera", tab: "overview" },
  { id: "bedCheck", tab: "overview" },
  { id: "task", tab: "overview" },
  { id: "aceSummary", tab: "overview" },
  // ACE / Filaments & Drying
  { id: "spools", tab: "ace" },
  { id: "drying", tab: "ace" },
  { id: "feedRetract", tab: "ace" },
  // Brix Copilot
  { id: "copilot", tab: "brix" },
  { id: "quickActions", tab: "brix" },
  // Thermal & Fans
  { id: "nozzle", tab: "thermal" },
  { id: "bed", tab: "thermal" },
  { id: "fans", tab: "thermal" },
  // Axis & Movement
  { id: "jog", tab: "axis" },
  { id: "home", tab: "axis" },
  { id: "motors", tab: "axis" },
  // Settings
  { id: "light", tab: "settings" },
  { id: "ai", tab: "settings" },
  { id: "aceConfig", tab: "settings" },
  { id: "rename", tab: "settings" },
  { id: "firmwareUpdate", tab: "settings" },
  // Device
  { id: "deviceInfo", tab: "device" },
  { id: "lubrication", tab: "device" },
];

export function matchTabSubFeatures(tab: WorkbenchSideTab, rawQuery: string): WorkbenchFeature[] {
  const tokens = foldText(rawQuery.trim())
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return [];

  return WORKBENCH_FEATURES.filter((feat) => {
    if (feat.tab !== tab) return false;
    const haystack = foldText(`${t.printer.workbench.subFeatures[feat.id]} ${t.printer.workbench.keywords[feat.id]}`);
    return tokens.every((tok) => haystack.includes(tok));
  });
}
