import type { FilamentInfo } from "../types";

/** What the name of a material tells. Profiles of every brand write it alike ("PETG", "PA6-CF"), and little else. */
export const SHRINKS = /^(ABS|ASA|PC(?!TG)|PA|PPA|PPS|PP|PE(?![A-Z])|HIPS|SBS)/i;
export const STICKY = /^(PET|PETG|PCTG|TPU|TPE|PEBA|EVA)\b/i;
export const SOFT = /^(TPU|TPE|PEBA|EVA)\b/i;
/** Materials whose layers part when the fan blows hard. PLA wants all the air it can get. */
export const windShy = (material: string) => SHRINKS.test(material) || /^(PET|PETG|PCTG)\b/i.test(material);

const FILLED = /[- ](CF|GF)\d*\b|\b(glow|wood|marble|sparkle|glitter)\b/i;
/** Carbon, glass, wood, glitter: grains that rub the nozzle and block a small one. */
export const isFilled = (f: FilamentInfo) => FILLED.test(f.material) || FILLED.test(f.name) || (f.needsHardness ?? 0) >= 20;
/** Of those, the ones that wear a soft nozzle down. */
export const wearsNozzle = (f: FilamentInfo) => (f.needsHardness ?? 0) >= 20 || /[- ](CF|GF)\d*\b|\bglow\b/i.test(`${f.material} ${f.name}`);

/** Around this many °C the material starts to give way; null for the ones that are soft anyway. First match counts. */
const GIVES_WAY: [RegExp, number | null][] = [
  [SOFT, null],
  [/^(PLA|PVA|BVOH)/i, 55],
  [/^PET[A-Z]*-(CF|GF)/i, 75],
  [/^(PETG|PET|PCTG)/i, 70],
  [/^(ABS|ASA|HIPS|SBS)/i, 95],
  [/^(PC|PA|PPA|PPS|PP)/i, 100],
];
export const givesWayAt = (material: string): number | null => GIVES_WAY.find(([re]) => re.test(material))?.[1] ?? null;
/** A part in the sun or in a parked car gets this hot. */
export const SUN_C = 65;
export const standsSun = (material: string) => (givesWayAt(material) ?? 0) >= SUN_C;

/** Materials of one group melt at close enough temperatures to share a nozzle and stick to each other a little. */
type Heat = "low" | "mid" | "high";
const HEAT: [RegExp, Heat][] = [
  [/^(PLA|PVA|PCTG|TPU|TPE)/i, "low"],
  [/^PET[A-Z]*-(CF|GF)/i, "high"],
  [/^(PETG|PET)\b/i, "low"],
  [/^(ABS|ASA|PC|PA|PPA|PPS)/i, "high"],
  [/^(HIPS|PE|PP|EVA|BVOH)/i, "mid"],
];
const heatOf = (material: string) => HEAT.find(([re]) => re.test(material))?.[1];
/** Two materials of the print that need heats too far apart, which blocks the nozzle. */
export function unmixable(filaments: readonly FilamentInfo[]): [string, string] | null {
  for (const a of filaments)
    for (const b of filaments) {
      const [x, y] = [heatOf(a.material), heatOf(b.material)];
      if (x === "high" && y !== undefined && y !== "high") return [a.material, b.material];
      if (x === "mid" && y === "low") return [a.material, b.material];
    }
  return null;
}

/** Drinks water from the air in days, and then prints with bubbles and strings. */
export const drinksWater = (material: string) => /^(PA|PPA|PC(?!TG)|PVA|BVOH|TPU|TPE|PEBA|PET[A-Z]*-(CF|GF))/i.test(material);

/** Too soft for the wheels of a filament changer, unless it is one made for that. */
export const jamsChanger = (f: FilamentInfo) => SOFT.test(f.material) && !/\b(for )?(AMS|ACE)\b/i.test(`${f.name} ${f.material}`);
