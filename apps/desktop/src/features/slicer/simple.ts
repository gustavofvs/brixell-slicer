import type { ProcessInfo, SettingValue } from "./types";

/**
 * Simple mode is made of choices, never numbers: each choice sets a few
 * settings at once. Advanced mode shows those same settings one by one.
 */
export type Choice = { id: string; values: Record<string, SettingValue> };

/** The engine looks at the parts and decides: none, or only where they would fall. */
export const AUTO_SUPPORT = { enable_support: true, brixell_support_auto: true } satisfies Record<string, SettingValue>;

const byHand = { enable_support: true, brixell_support_auto: false, support_type: "tree(auto)" } satisfies Record<string, SettingValue>;

export const SUPPORT_CHOICES: Choice[] = [
  { id: "auto", values: AUTO_SUPPORT },
  { id: "none", values: { enable_support: false } },
  { id: "plate", values: { ...byHand, support_on_build_plate_only: true, brixell_support_everything: false } },
  { id: "everywhere", values: { ...byHand, support_on_build_plate_only: false, brixell_support_everything: true } },
];

/**
 * Settings from before there was "automatic" said what they wanted of supports:
 * it stays so, also where the preset now decides by itself.
 */
export function keepSupportChoice(values: Record<string, SettingValue>): Record<string, SettingValue> {
  return "enable_support" in values && !("brixell_support_auto" in values) ? { ...values, brixell_support_auto: false } : values;
}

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

/**
 * The extreme preset first, then one preset per layer height, from fastest to
 * most detailed. What counts as fast follows the nozzle: 0.40 mm layers
 * are a 0.8 mm nozzle's standard, not its draft. `usual` is the printer's own preset, picked for its level.
 */
export function qualityLevels(processes: ProcessInfo[], nozzle = 0.4, usual?: string): { level: QualityLevel; process: ProcessInfo }[] {
  const levelOf = (mm: number): QualityLevel => {
    const h = mm * (0.4 / (nozzle || 0.4));
    return h >= 0.27 ? "draft" : h >= 0.23 ? "fast" : h >= 0.19 ? "standard" : h >= 0.15 ? "fine" : h >= 0.11 ? "detailed" : "ultra";
  };
  const order: QualityLevel[] = ["extreme", "draft", "fast", "standard", "fine", "detailed", "ultra"];
  const best = new Map<QualityLevel, ProcessInfo>();
  // The tuned presets first, then the vendor's "Standard" and "High Quality".
  // The user's own presets last: simple mode shows the bundled levels.
  const rank = (p: ProcessInfo) =>
    p.user ? 5 : isRecommended(p) ? 0 : p.name === usual ? 1 : /\bstandard\b/i.test(p.name) ? 2 : isHighQuality(p) ? 4 : 3;
  const sorted = [...processes].sort((a, b) => rank(a) - rank(b));
  for (const p of sorted) {
    const level = isExtreme(p) ? "extreme" : levelOf(p.layerHeight);
    if (!best.has(level)) best.set(level, p);
  }
  return order.filter((l) => best.has(l)).map((level) => ({ level, process: best.get(level)! }));
}

/** What the maker calls a preset, without its layer height and printer: "0.16mm High Quality @BBL A1" is "High Quality". */
export function presetKind(p: ProcessInfo): string {
  return p.name
    .replace(/@.*$/, "")
    .replace(/^[\d.]+\s*mm\s*/i, "")
    .trim();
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
