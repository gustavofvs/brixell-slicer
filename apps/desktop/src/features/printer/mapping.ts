import type { CloudAceSlot, PrinterDetail, SlotMapping } from "./cloudApi";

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

/**
 * First guess for each filament: the slot with the same number when it is
 * loaded (the plate's slot 1 is the ACE's slot 1), otherwise a loaded slot
 * with the same material, otherwise any free loaded slot.
 */
export function suggestSlots(used: UsedFilament[], slots: CloudAceSlot[], plateMaterials: string[]): Record<number, number> {
  const taken = new Set<number>();
  const pick: Record<number, number> = {};
  const free = (s: CloudAceSlot) => !taken.has(s.index);
  for (const { filament } of used) {
    const want = plateMaterials[filament] ?? "";
    const slot =
      slots.find((s) => s.index === filament && free(s)) ?? slots.find((s) => free(s) && want !== "" && s.material.toUpperCase() === want) ?? slots.find(free);
    if (slot) {
      pick[filament] = slot.index;
      taken.add(slot.index);
    }
  }
  return pick;
}

/** Mapping to send, or null while a filament has no slot or two share one. */
export function buildMapping(used: UsedFilament[], slots: CloudAceSlot[], chosen: Record<number, number>): SlotMapping[] | null {
  const seen = new Set<number>();
  const out: SlotMapping[] = [];
  for (const { filament, grams } of used) {
    const slot = slots.find((s) => s.index === chosen[filament]);
    if (!slot || seen.has(slot.index)) return null;
    seen.add(slot.index);
    out.push({ filament, slot: slot.index, material: slot.material || "PLA", color: slot.color, grams });
  }
  return out;
}

/** A printer model as the profiles and the cloud both spell it: "Anycubic Kobra 4 Combo" and "Kobra 4" are one. */
export function modelKey(model: string): string {
  return model
    .toLowerCase()
    .replace(/^\s*anycubic\s+/, "")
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
