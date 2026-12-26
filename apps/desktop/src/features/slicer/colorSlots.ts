/**
 * Projects made for someone else's printer (`askColors`, see docs/project-links.md)
 * can't know where each spool sits: on opening, the app asks which slot has
 * each color and moves the parts to those slots.
 */
import { useSyncExternalStore } from "react";
import type { CloudAceSlot, PrinterDetail } from "../printer/cloudApi";
import { hexOf } from "../printer/aceSync";
import { hexRgb, materialOf, suggestSlots } from "../printer/mapping";
import { ACE_SLOTS, MAX_SLOTS, SLOT_COLORS, type AceSlot } from "./state";

/** A color of the project, with the name its author gave it. */
export interface AskedColor extends AceSlot {
  name?: string;
}

let asked: AskedColor[] | null = null;
const listeners = new Set<() => void>();

export function askColorSlots(colors: AskedColor[] | null): void {
  asked = colors;
  listeners.forEach((l) => l());
}

export function useAskedColors(): AskedColor[] | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => asked,
  );
}

/** What each place of the changer has, in order; empty when it wasn't read. */
export function spoolsOf(detail: PrinterDetail): CloudAceSlot[] {
  return detail.ace
    .filter((b) => !b.external)
    .flatMap((b) => b.slots)
    .sort((a, b) => a.index - b.index)
    .slice(0, MAX_SLOTS)
    .map((s, index) => ({ ...s, index }));
}

/** How many places to offer: the changer's, and never fewer than the colors. */
export function placeCount(colors: AskedColor[], spools: CloudAceSlot[]): number {
  return Math.min(MAX_SLOTS, Math.max(spools.length || ACE_SLOTS, colors.length));
}

/** First guess of each color's place (from 0): the spool that looks like it, else the project's order. */
export function guessPlaces(colors: AskedColor[], spools: CloudAceSlot[]): number[] {
  const used = colors.map((_, filament) => ({ filament, grams: 1 }));
  const seen = suggestSlots(
    used,
    spools.filter((s) => s.loaded),
    colors.map((c) => materialOf(c.filament)),
    colors.map((c) => c.color),
  );
  const taken = new Set(Object.values(seen));
  const free = Array.from({ length: placeCount(colors, spools) }, (_, i) => i).filter((i) => !taken.has(i));
  return colors.map((_, i) => seen[i] ?? free.splice(Math.max(0, free.indexOf(i)), 1)[0]!);
}

/** Puts a color in a place; the one that was there takes the place it leaves. */
export function choosePlace(places: number[], color: number, place: number): number[] {
  return places.map((p, i) => (i === color ? place : p === place ? places[color]! : p));
}

/** The plate's slots once each color is in its place. A spool that was read shows its own color. */
export function slotsInPlaces(colors: AskedColor[], places: number[], spools: CloudAceSlot[], current: AceSlot[], read: AceSlot[]): AceSlot[] {
  return Array.from({ length: placeCount(colors, spools) }, (_, place): AceSlot => {
    const color = colors[places.indexOf(place)];
    if (!color) return read[place] ?? { filament: current[0]?.filament ?? colors[0]!.filament, color: SLOT_COLORS[place] ?? "#cccccc" };
    const spool = spools[place];
    const nozzle = read[place]?.nozzle ?? color.nozzle;
    return {
      filament: color.filament,
      color: spool?.loaded && hexRgb(color.color) ? hexOf(spool.color) : color.color,
      ...(nozzle === undefined ? {} : { nozzle }),
    };
  });
}

/** Colors placed on a spool of another material, which would print at the wrong temperature. */
export function wrongMaterials(colors: AskedColor[], places: number[], spools: CloudAceSlot[]): { color: number; want: string; has: string }[] {
  return colors.flatMap((c, color) => {
    const spool = spools[places[color]!];
    const want = materialOf(c.filament);
    return spool?.loaded && want && spool.material && !spool.material.toUpperCase().startsWith(want) ? [{ color, want, has: spool.material }] : [];
  });
}
