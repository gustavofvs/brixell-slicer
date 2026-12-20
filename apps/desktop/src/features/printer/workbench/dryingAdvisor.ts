import type { CloudAceSlot } from "../cloudApi";

export interface DryingProfile {
  material: string;
  temp: number;
  maxSafeTemp: number;
  hours: number;
  quickHours: number;
  deepHours: number;
  summary: string;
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
    summary: "Ideal para remover umidade leve sem amolecer o rolo.",
  },
  "PLA+": {
    material: "PLA+",
    temp: 45,
    maxSafeTemp: 50,
    hours: 4,
    quickHours: 2,
    deepHours: 6,
    summary: "Mantém a rigidez do carreto e evita fios finos.",
  },
  "PLA SILK": {
    material: "PLA Silk",
    temp: 45,
    maxSafeTemp: 48,
    hours: 4,
    quickHours: 2,
    deepHours: 6,
    summary: "Baixa temperatura para preservar o brilho sedoso.",
  },
  PETG: {
    material: "PETG",
    temp: 55,
    maxSafeTemp: 65,
    hours: 4,
    quickHours: 3,
    deepHours: 6,
    summary: "Reduz estalos no bico e elimina stringing.",
  },
  TPU: {
    material: "TPU",
    temp: 50,
    maxSafeTemp: 55,
    hours: 4,
    quickHours: 3,
    deepHours: 8,
    summary: "TPU absorve água rápido; secagem melhora a extrusão.",
  },
  ABS: {
    material: "ABS",
    temp: 55,
    maxSafeTemp: 65,
    hours: 6,
    quickHours: 4,
    deepHours: 8,
    summary: "Secagem mais longa para peças mecânicas estáveis.",
  },
  ASA: {
    material: "ASA",
    temp: 55,
    maxSafeTemp: 65,
    hours: 6,
    quickHours: 4,
    deepHours: 8,
    summary: "Evita bolhas e delaminação em uso externo.",
  },
  PA: {
    material: "PA",
    temp: 65,
    maxSafeTemp: 65,
    hours: 8,
    quickHours: 4,
    deepHours: 12,
    summary: "Nylon é muito higroscópico; use o ciclo mais longo possível.",
  },
  PC: {
    material: "PC",
    temp: 65,
    maxSafeTemp: 65,
    hours: 8,
    quickHours: 4,
    deepHours: 12,
    summary: "Policarbonato pede temperatura máxima do ACE.",
  },
  HIPS: {
    material: "HIPS",
    temp: 55,
    maxSafeTemp: 60,
    hours: 4,
    quickHours: 3,
    deepHours: 6,
    summary: "Bom equilíbrio para suportes solúveis e protótipos.",
  },
  PVA: {
    material: "PVA",
    temp: 45,
    maxSafeTemp: 50,
    hours: 6,
    quickHours: 4,
    deepHours: 10,
    summary: "Suporte solúvel sensível ao calor; mantenha em 45°C.",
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
      reason: "Nenhum carretel identificado neste ACE. Sugestão segura padrão: 45°C por 4 h.",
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
      reason: `Detectei ${list} juntos neste ACE. Limitei a ${safestProfile.temp}°C para não deformar o ${safestProfile.material}.`,
    };
  }

  return {
    temp: safestProfile.temp,
    hours: longestHours,
    materials: uniqueMaterials,
    mixedCap: false,
    limitingMaterial: null,
    reason: `Baseado em ${list} carregado: ${safestProfile.temp}°C por ${longestHours} h. ${safestProfile.summary}`,
  };
}

export function checkDryingSafety(slots: CloudAceSlot[], temp: number): string | null {
  const loaded = slots.filter((s) => s.loaded && s.material.trim() !== "");
  for (const s of loaded) {
    const profile = profileForMaterial(s.material);
    if (temp > profile.maxSafeTemp) {
      return `Atenção: ${temp}°C pode amolecer ou deformar o ${s.material} (limite seguro: ${profile.maxSafeTemp}°C).`;
    }
  }
  return null;
}
