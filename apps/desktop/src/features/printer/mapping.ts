import type { CloudAceBox, CloudAceSlot, PrinterDetail, SlotMapping } from "./cloudApi";

/** A filament the G-code uses: its number (from 0) and grams. */
export interface UsedFilament {
  filament: number;
  grams: number;
}

/** Filaments with any grams; a slice with no per-filament numbers counts as filament 0. */
export function usedFilaments(gramsPerFilament: number[]): UsedFilament[] {
  const used = gramsPerFilament.map((grams, filament) => ({ filament, grams })).filter((f) => f.grams > 0);
  return used.length > 0 ? used : [{ filament: 0, grams: gramsPerFilament[0] ?? 0 }];
}

export function loadedSlots(detail: PrinterDetail): CloudAceSlot[] {
  return detail.ace.flatMap((b) => b.slots).filter((s) => s.loaded);
}

/** "Anycubic PLA @Kobra 4" → "PLA"; "" when no known material is in the name. */
export function materialOf(profile: string): string {
  const m = /\b(PLA|PETG|ABS|ASA|TPU|PA|PC|HIPS|PVA)\b/i.exec(profile);
  return m?.[1] ? m[1].toUpperCase() : "";
}

/** "#1fa2ff" → [31, 162, 255]; null for anything else. */
export function hexRgb(hex: string | undefined): [number, number, number] | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null;
}

/** Close enough to be the same spool: the plate's color came from the ACE, or was picked by eye. */
const SAME_COLOR = 40;
const sameColor = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) <= SAME_COLOR;

/** Whether a slot can feed a filament. */
export type Feeds = (filament: number, slot: CloudAceSlot) => boolean;

/**
 * On a printer with two nozzles, a box feeds only its own. `nozzles` is the
 * one each filament was sliced for, 0 the left one; the box counts from the right.
 */
export function feedsNozzle(boxes: CloudAceBox[], nozzles: number[] | undefined): Feeds {
  const side = new Map(boxes.flatMap((b) => b.slots.map((s) => [s.index, b.nozzle] as const)));
  return (filament, slot) => {
    const box = side.get(slot.index);
    const wants = nozzles?.[filament];
    return box == null || wants === undefined || box === 1 - wants;
  };
}

/**
 * First guess for each filament: the loaded slot with its material and color,
 * the same number first (the plate's slot 1 is the ACE's slot 1); then the one
 * with the same number, one with the same material, or any free loaded slot.
 */
export function suggestSlots(used: UsedFilament[], slots: CloudAceSlot[], plateMaterials: string[], plateColors: string[] = [], feeds: Feeds = () => true): Record<number, number> {
  const taken = new Set<number>();
  const pick: Record<number, number> = {};
  const free = (s: CloudAceSlot) => !taken.has(s.index);
  // Sure matches first, so a guess never takes the spool another filament is waiting for.
  for (const { filament } of used) {
    const color = hexRgb(plateColors[filament]);
    const want = plateMaterials[filament] ?? "";
    const same = color ? slots.filter((s) => free(s) && feeds(filament, s) && s.material.toUpperCase() === want && sameColor(s.color, color)) : [];
    const slot = same.find((s) => s.index === filament) ?? same[0];
    if (slot) {
      pick[filament] = slot.index;
      taken.add(slot.index);
    }
  }
  for (const { filament } of used) {
    if (pick[filament] !== undefined) continue;
    const want = plateMaterials[filament] ?? "";
    const open = slots.filter((s) => free(s) && feeds(filament, s));
    const slot = open.find((s) => s.index === filament) ?? open.find((s) => want !== "" && s.material.toUpperCase() === want) ?? open[0];
    if (slot) {
      pick[filament] = slot.index;
      taken.add(slot.index);
    }
  }
  return pick;
}

/** Mapping to send, or null while a filament has no slot that feeds it or two share one. */
export function buildMapping(
  used: UsedFilament[],
  slots: CloudAceSlot[],
  chosen: Record<number, number>,
  plateMaterials: string[] = [],
  feeds: Feeds = () => true,
): SlotMapping[] | null {
  const seen = new Set<number>();
  const out: SlotMapping[] = [];
  for (const { filament, grams } of used) {
    const slot = slots.find((s) => s.index === chosen[filament]);
    if (!slot || seen.has(slot.index) || !feeds(filament, slot)) return null;
    seen.add(slot.index);
    out.push({ filament, slot: slot.index, material: slot.material || plateMaterials[filament] || "PLA", color: slot.color, grams });
  }
  return out;
}

/** A printer model as the profiles and the cloud both spell it: "Anycubic Kobra 4 Combo" and "Kobra 4" are one. */
export function modelKey(model: string): string {
  return model
    .toLowerCase()
    .replace(/^\s*(anycubic|bambu\s+lab)\s+/, "")
    .replace(/\s+\d+([.,]\d+)?\s*(mm\s*)?nozzle.*$/, "")
    .replace(/\s+combo\s*$/, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Whether a printer is surely not the one the plate was sliced for: both are
 * models the app knows, and they differ. A name the cloud spells in a way of
 * its own passes, so a good print is never held back.
 */
export function isOtherModel(printer: string, sliced: string | undefined, known: readonly string[]): boolean {
  if (!sliced) return false;
  const key = modelKey(printer);
  return key !== modelKey(sliced) && known.some((m) => modelKey(m) === key);
}

export function rgbCss([r, g, b]: [number, number, number]): string {
  return `rgb(${r} ${g} ${b})`;
}

/** Name for the printer screen: the first part's name, without extension. */
export function jobName(objectNames: string[]): string {
  const first = objectNames.find((n) => n.trim() !== "") ?? "";
  const stem = first.replace(/\.[^.]+$/, "").trim();
  return stem === "" ? "peca" : stem;
}
