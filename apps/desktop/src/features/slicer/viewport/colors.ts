import type { Feature } from "../types";

/** Preview colors per line type, chosen to read on light and dark backgrounds. */
export const FEATURE_COLORS: Record<Feature, string> = {
  outerWall: "#f08c00",
  innerWall: "#ffd43b",
  overhangWall: "#228be6",
  sparseInfill: "#c2255c",
  solidInfill: "#9c36b5",
  topSurface: "#e03131",
  bottomSurface: "#66a80f",
  bridge: "#15aabf",
  gapFill: "#ffffff",
  skirtBrim: "#20c997",
  support: "#5c940d",
  supportInterface: "#2f9e44",
  primeTower: "#868e96",
  ironing: "#ff8787",
  travel: "#495057",
  other: "#adb5bd",
};
