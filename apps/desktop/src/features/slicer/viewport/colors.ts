import type { Feature } from "../types";

/**
 * Preview colors per line type: the same palette Orca uses by default, so
 * anyone coming from Orca reads the preview at a glance.
 */
export const FEATURE_COLORS: Record<Feature, string> = {
  outerWall: "#ff7d38",
  innerWall: "#ffe64d",
  overhangWall: "#1f1fff",
  sparseInfill: "#b03029",
  solidInfill: "#9654cc",
  topSurface: "#f04040",
  bottomSurface: "#6666c7",
  bridge: "#4d80ba",
  gapFill: "#ffffff",
  skirtBrim: "#00876e",
  support: "#00ff00",
  supportInterface: "#008000",
  primeTower: "#b3e3ab",
  ironing: "#ff8c69",
  travel: "#38489b",
  other: "#5ed194",
};

/** Colors of the support and seam brushes, as Orca uses them: green adds, red blocks; seams blue and orange. */
export const PAINT_COLORS = {
  supportEnforce: "#27ae60",
  supportBlock: "#eb5757",
  seamEnforce: "#2f80ed",
  seamBlock: "#f2994a",
} as const;
