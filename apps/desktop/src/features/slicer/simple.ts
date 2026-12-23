import type { ProcessInfo, SettingValue } from "./types";

/**
 * Simple mode is made of choices, never numbers: each choice sets a few
 * settings at once. Advanced mode shows those same settings one by one.
 */
export type Choice = { id: string; values: Record<string, SettingValue> };

export const SUPPORT_CHOICES: Choice[] = [
  { id: "none", values: { enable_support: false } },
  { id: "auto", values: { enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: true } },
  { id: "everywhere", values: { enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: false } },
];

export const ADHESION_CHOICES: Choice[] = [
  { id: "auto", values: { brim_type: "auto_brim" } },
  { id: "brim", values: { brim_type: "outer_only", brim_width: 8 } },
  { id: "none", values: { brim_type: "no_brim" } },
];

/** The choice whose values all match, or null when settings were changed by hand. */
export function matchChoice(values: Record<string, SettingValue>, choices: Choice[]): string | null {
  return choices.find((c) => Object.entries(c.values).every(([k, v]) => values[k] === v))?.id ?? null;
}

export type QualityLevel = "extreme" | "draft" | "fast" | "standard" | "fine" | "detailed" | "ultra";

/** The extreme preset first, then one preset per layer height, from fastest to most detailed. */
export function qualityLevels(processes: ProcessInfo[]): { level: QualityLevel; process: ProcessInfo }[] {
  const levelOf = (h: number): QualityLevel =>
    h >= 0.27 ? "draft" : h >= 0.23 ? "fast" : h >= 0.19 ? "standard" : h >= 0.15 ? "fine" : h >= 0.11 ? "detailed" : "ultra";
  const order: QualityLevel[] = ["extreme", "draft", "fast", "standard", "fine", "detailed", "ultra"];
  const best = new Map<QualityLevel, ProcessInfo>();
  // The tuned presets first, then the vendor's "Standard" and "High Quality".
  // The user's own presets last: simple mode shows the bundled levels.
  const rank = (p: ProcessInfo) => Number(p.user) * 4 + (isRecommended(p) ? 0 : isHighQuality(p) ? 2 : 1);
  const sorted = [...processes].sort((a, b) => rank(a) - rank(b));
  for (const p of sorted) {
    const level = isExtreme(p) ? "extreme" : levelOf(p.layerHeight);
    if (!best.has(level)) best.set(level, p);
  }
  return order.filter((l) => best.has(l)).map((level) => ({ level, process: best.get(level)! }));
}

/** Ours: hidden lines as fast as they go, visible ones slow, light inside. */
export function isExtreme(p: ProcessInfo): boolean {
  return !p.user && /extreme/i.test(p.name);
}

export function isHighQuality(p: ProcessInfo): boolean {
  return /high quality/i.test(p.name);
}

/** Tuned by us from the vendor's preset (resources/profiles/README.md). */
export function isRecommended(p: ProcessInfo): boolean {
  return /recommended/i.test(p.name);
}
