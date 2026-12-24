import { t } from "@/i18n";
import type { CloudAceSlot } from "../cloudApi";

const text = () => t.printer.workbench.dryingAdvice;

export interface DryingProfile {
  material: string;
  temp: number;
  maxSafeTemp: number;
  hours: number;
  quickHours: number;
  deepHours: number;
}

export type DryingCycle = "quick" | "recommended" | "deep";

export const DRYING_PROFILES: Record<string, DryingProfile> = {
  PLA: {
    material: "PLA",
    temp: 45,
    maxSafeTemp: 50,
    hours: 4,
    quickHours: 2,
    deepHours: 6,
  },
  "PLA+": {
    material: "PLA+",
    temp: 45,
    maxSafeTemp: 50,
    hours: 4,
    quickHours: 2,
    deepHours: 6,
  },
  "PLA SILK": {
    material: "PLA Silk",
    temp: 45,
    maxSafeTemp: 48,
    hours: 4,
    quickHours: 2,
    deepHours: 6,
  },
  PETG: {
    material: "PETG",
    temp: 55,
    maxSafeTemp: 65,
    hours: 4,
    quickHours: 3,
    deepHours: 6,
  },
  TPU: {
    material: "TPU",
    temp: 50,
    maxSafeTemp: 55,
    hours: 4,
    quickHours: 3,
    deepHours: 8,
  },
  ABS: {
    material: "ABS",
    temp: 55,
    maxSafeTemp: 65,
    hours: 6,
    quickHours: 4,
    deepHours: 8,
  },
  ASA: {
    material: "ASA",
    temp: 55,
    maxSafeTemp: 65,
    hours: 6,
    quickHours: 4,
    deepHours: 8,
  },
  PA: {
    material: "PA",
    temp: 65,
    maxSafeTemp: 65,
    hours: 8,
    quickHours: 4,
    deepHours: 12,
  },
  PC: {
    material: "PC",
    temp: 65,
    maxSafeTemp: 65,
    hours: 8,
    quickHours: 4,
    deepHours: 12,
  },
  HIPS: {
    material: "HIPS",
    temp: 55,
    maxSafeTemp: 60,
    hours: 4,
    quickHours: 3,
    deepHours: 6,
  },
  PVA: {
    material: "PVA",
    temp: 45,
    maxSafeTemp: 50,
    hours: 6,
    quickHours: 4,
    deepHours: 10,
  },
};

export function profileForMaterial(raw: string): DryingProfile {
  const key = raw.trim().toUpperCase();
  if (DRYING_PROFILES[key]) return DRYING_PROFILES[key];
  if (key.includes("SILK")) return DRYING_PROFILES["PLA SILK"]!;
  if (key.includes("PLA+")) return DRYING_PROFILES["PLA+"]!;
  if (key.includes("PLA")) return DRYING_PROFILES.PLA!;
  if (key.includes("PETG")) return DRYING_PROFILES.PETG!;
  if (key.includes("TPU")) return DRYING_PROFILES.TPU!;
  if (key.includes("ABS")) return DRYING_PROFILES.ABS!;
  if (key.includes("ASA")) return DRYING_PROFILES.ASA!;
  if (key.includes("PA") || key.includes("NYLON")) return DRYING_PROFILES.PA!;
  if (key.includes("PC")) return DRYING_PROFILES.PC!;
  if (key.includes("PVA")) return DRYING_PROFILES.PVA!;
  if (key.includes("HIPS")) return DRYING_PROFILES.HIPS!;
  return DRYING_PROFILES.PLA!;
}

export function cycleHours(profile: DryingProfile, cycle: DryingCycle): number {
  switch (cycle) {
    case "quick":
      return profile.quickHours;
    case "deep":
      return profile.deepHours;
    default:
      return profile.hours;
  }
}

export interface DryingRecommendation {
  temp: number;
  hours: number;
  materials: string[];
  mixedCap: boolean;
  limitingMaterial: string | null;
  reason: string;
}

/**
 * Computes the safest drying recommendation across all spools currently loaded
 * in an ACE box. If PLA is mixed with PETG/ABS, caps temperature to avoid
 * softening the PLA spool.
 */
export function recommendDrying(slots: CloudAceSlot[]): DryingRecommendation {
  const loaded = slots.filter((s) => s.loaded && s.material.trim() !== "");
  if (loaded.length === 0) {
    return {
      temp: 45,
      hours: 4,
      materials: [],
      mixedCap: false,
      limitingMaterial: null,
      reason: text().nothingLoaded,
    };
  }

  const uniqueMaterials: string[] = [];
  const profiles: DryingProfile[] = [];
  for (const s of loaded) {
    const label = s.material.trim().toUpperCase();
    if (!uniqueMaterials.includes(label)) {
      uniqueMaterials.push(label);
      profiles.push(profileForMaterial(label));
    }
  }

  // Pick the lowest safe cap so no loaded spool warps or fuses together.
  const safestProfile = profiles.reduce((a, b) => (a.temp <= b.temp ? a : b));
  const highestTarget = profiles.reduce((a, b) => (a.temp >= b.temp ? a : b));
  const longestHours = Math.max(...profiles.map((p) => p.hours));
  const mixedCap = safestProfile.temp < highestTarget.temp;
  const list = uniqueMaterials.join(" + ");

  if (mixedCap) {
    return {
      temp: safestProfile.temp,
      hours: Math.max(longestHours, safestProfile.hours),
      materials: uniqueMaterials,
      mixedCap: true,
      limitingMaterial: safestProfile.material,
      reason: text().mixed(list, safestProfile.temp, safestProfile.material),
    };
  }

  return {
    temp: safestProfile.temp,
    hours: longestHours,
    materials: uniqueMaterials,
    mixedCap: false,
    limitingMaterial: null,
    reason: text().based(list, safestProfile.temp, longestHours, text().why[safestProfile.material] ?? ""),
  };
}

export function checkDryingSafety(slots: CloudAceSlot[], temp: number): string | null {
  const loaded = slots.filter((s) => s.loaded && s.material.trim() !== "");
  for (const s of loaded) {
    const profile = profileForMaterial(s.material);
    if (temp > profile.maxSafeTemp) {
      return text().tooHot(temp, s.material, profile.maxSafeTemp);
    }
  }
  return null;
}
