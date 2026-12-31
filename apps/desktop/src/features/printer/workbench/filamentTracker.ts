import { formatNumber } from "@/lib/format";
import { hexOf } from "../aceSync";
import { colorPlanOf } from "../colorPlan";
import type { CloudAceSlot, CloudJob, PrinterDetail } from "../cloudApi";

export type SpoolFillTier = "empty" | "low" | "quarter" | "half" | "full";
export type SpoolStockStatus = "empty" | "critical" | "low" | "ok";

export const DEFAULT_CAPACITY_GRAMS = 1000;
export const CAPACITY_PRESETS = [250, 500, 1000, 2000] as const;

export interface TrackedSpool {
  capacityGrams: number;
  remainingGrams: number;
  material: string;
  colorHex: string;
  lastJobId: number | null;
  lastJobMm: number;
  updatedAt: number;
  /** When the person last said how much is left. */
  weighedAt?: number;
}

/** A weight given this shortly before the printer reports another color was already about the new spool. */
const JUST_WEIGHED_MS = 2 * 60_000;

export type SpoolInventory = Record<string, TrackedSpool>;

const DENSITY_TABLE: [RegExp, number][] = [
  [/PETG/i, 1.27],
  [/ABS/i, 1.04],
  [/ASA/i, 1.07],
  [/TPU|TPE/i, 1.21],
  [/\bPA|NYLON/i, 1.14],
  [/\bPC\b/i, 1.20],
  [/HIPS/i, 1.04],
  [/PVA/i, 1.23],
  [/PLA/i, 1.24],
];

/** Typical density (g/cm³) for common 1.75 mm FDM filaments. */
export function materialDensity(material: string): number {
  const m = material.trim();
  for (const [pattern, density] of DENSITY_TABLE) {
    if (pattern.test(m)) return density;
  }
  return 1.24;
}

/** Converts extruded length in mm of 1.75 mm filament to grams. */
export function mmToGrams(mm: number, material: string): number {
  if (!Number.isFinite(mm) || mm <= 0) return 0;
  const cm = mm / 10;
  const radiusCm = 0.0875;
  const volumeCm3 = cm * Math.PI * radiusCm * radiusCm;
  return volumeCm3 * materialDensity(material);
}

export interface SpoolFillLevel {
  ratio: number;
  percent: number;
  tier: SpoolFillTier;
  status: SpoolStockStatus;
}

export function spoolFillLevel(remainingGrams: number, capacityGrams: number): SpoolFillLevel {
  const cap = capacityGrams > 0 ? capacityGrams : DEFAULT_CAPACITY_GRAMS;
  const rem = Math.max(0, remainingGrams);
  const ratio = Math.max(0, Math.min(1, rem / cap));
  const percent = Math.round(ratio * 100);

  let tier: SpoolFillTier;
  if (ratio <= 0) tier = "empty";
  else if (ratio <= 0.2) tier = "low";
  else if (ratio <= 0.42) tier = "quarter";
  else if (ratio <= 0.72) tier = "half";
  else tier = "full";

  let status: SpoolStockStatus;
  if (rem <= 0) status = "empty";
  else if (ratio <= 0.12) status = "critical";
  else if (ratio <= 0.25) status = "low";
  else status = "ok";

  return { ratio, percent, tier, status };
}

export function formatGrams(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return "0 g";
  if (grams < 10) return `${formatNumber(grams, 1)} g`;
  return `${Math.round(grams)} g`;
}

export function spoolStorageKey(printerId: number): string {
  return `brixell.printer.spools.v1.${printerId}`;
}

export function loadSpoolInventory(printerId: number): SpoolInventory {
  try {
    const raw = localStorage.getItem(spoolStorageKey(printerId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as SpoolInventory;
  } catch {
    return {};
  }
}

export function saveSpoolInventory(printerId: number, inv: SpoolInventory): void {
  try {
    localStorage.setItem(spoolStorageKey(printerId), JSON.stringify(inv));
  } catch {
    // Ignore storage quota or blocked storage errors.
  }
}

function clampCapacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CAPACITY_GRAMS;
  return Math.max(50, Math.min(10_000, Math.round(value)));
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function updateSpoolWeight(
  inv: SpoolInventory,
  slot: CloudAceSlot,
  remainingGrams: number,
  capacityGrams: number,
  now = 0,
): SpoolInventory {
  const key = String(slot.index);
  const prev = inv[key];
  const cap = clampCapacity(capacityGrams);
  const rem = roundTenth(Math.max(0, Math.min(cap, Number.isFinite(remainingGrams) ? remainingGrams : cap)));
  return {
    ...inv,
    [key]: {
      capacityGrams: cap,
      remainingGrams: rem,
      material: slot.material || prev?.material || "PLA",
      colorHex: hexOf(slot.color),
      lastJobId: prev?.lastJobId ?? null,
      lastJobMm: prev?.lastJobMm ?? 0,
      updatedAt: now || prev?.updatedAt || 0,
      weighedAt: now,
    },
  };
}

/**
 * Ensures loaded ACE slots are initialized in inventory and deducts incremental
 * extruded grams from the actively feeding slot while a job is running.
 */
export function reconcileInventory(
  inv: SpoolInventory,
  detail: PrinterDetail,
  job: CloudJob | null,
  now = 0,
): { inventory: SpoolInventory; changed: boolean } {
  let next = inv;
  let changed = false;

  const ensureMutated = () => {
    if (next === inv) next = { ...inv };
  };

  for (const box of detail.ace) {
    for (const slot of box.slots) {
      if (!slot.loaded) continue;
      const key = String(slot.index);
      const colorHex = hexOf(slot.color);
      const material = slot.material || "PLA";
      // A spool that tells how much is left knows better than any count.
      if (slot.remain != null) {
        const before = next[key];
        const capacityGrams = before?.capacityGrams ?? DEFAULT_CAPACITY_GRAMS;
        const remainingGrams = roundTenth((capacityGrams * slot.remain) / 100);
        if (before?.remainingGrams !== remainingGrams || before.material !== material || before.colorHex !== colorHex) {
          ensureMutated();
          next[key] = { capacityGrams, remainingGrams, material, colorHex, lastJobId: null, lastJobMm: 0, updatedAt: now };
          changed = true;
        }
        continue;
      }
      const existing = next[key];
      if (!existing) {
        ensureMutated();
        next[key] = {
          capacityGrams: DEFAULT_CAPACITY_GRAMS,
          remainingGrams: DEFAULT_CAPACITY_GRAMS,
          material,
          colorHex,
          lastJobId: null,
          lastJobMm: 0,
          updatedAt: now,
        };
        changed = true;
      } else if (slot.material && (existing.material !== material || existing.colorHex !== colorHex)) {
        // Without a material the printer has not read the spool yet, which says nothing.
        ensureMutated();
        // Another spool: it starts full, and what this print used so far came from the one before.
        const ended = job !== null && existing.lastJobId === job.projectId && (job.state === "finished" || job.state === "cancelled");
        next[key] = {
          ...existing,
          remainingGrams: now - (existing.weighedAt ?? -Infinity) < JUST_WEIGHED_MS ? existing.remainingGrams : existing.capacityGrams,
          lastJobMm: ended ? Math.max(existing.lastJobMm, job.filamentUsedMm ?? 0) : existing.lastJobMm,
          material,
          colorHex,
          updatedAt: now || existing.updatedAt,
        };
        changed = true;
      }
    }
  }

  if (job && (job.state === "printing" || job.state === "paused") && job.filamentUsedMm !== null && job.filamentUsedMm > 0) {
    const activeBox = detail.ace.find((b) => b.loadedSlot !== null && b.loadedSlot >= 0);
    const activeSlot = activeBox && activeBox.loadedSlot !== null ? activeBox.slots[activeBox.loadedSlot] : undefined;
    if (activeSlot && activeSlot.loaded) {
      const key = String(activeSlot.index);
      const entry = next[key];
      if (entry) {
        // The printer counts the whole job, so what earlier slots used is already deducted from them.
        const prevMm = Math.max(0, ...Object.values(next).map((s) => (s.lastJobId === job.projectId ? s.lastJobMm : 0)));
        const deltaMm = Math.max(0, job.filamentUsedMm - prevMm);
        if (deltaMm > 0 || entry.lastJobId !== job.projectId) {
          const usedGrams = mmToGrams(deltaMm, activeSlot.material || entry.material);
          const remaining = roundTenth(Math.max(0, entry.remainingGrams - usedGrams));
          ensureMutated();
          next[key] = {
            ...entry,
            remainingGrams: remaining,
            lastJobId: job.projectId,
            lastJobMm: job.filamentUsedMm,
            updatedAt: now || entry.updatedAt,
          };
          changed = true;
        }
      }
    }
  }

  // The end of a print nobody watched: what is left to count belongs to the spool that was feeding it.
  // With several colors there is no telling which one, so those stay as last seen.
  if (job && (job.state === "finished" || job.state === "cancelled") && job.filamentUsedMm !== null && !colorPlanOf(job)) {
    const fed = Object.entries(next).filter(([, s]) => s.lastJobId === job.projectId);
    const [key, entry] = fed[0] ?? [];
    if (fed.length === 1 && key && entry && job.filamentUsedMm > entry.lastJobMm) {
      ensureMutated();
      const usedGrams = mmToGrams(job.filamentUsedMm - entry.lastJobMm, entry.material);
      next[key] = {
        ...entry,
        remainingGrams: roundTenth(Math.max(0, entry.remainingGrams - usedGrams)),
        lastJobMm: job.filamentUsedMm,
        updatedAt: now || entry.updatedAt,
      };
      changed = true;
    }
  }

  return { inventory: next, changed };
}
