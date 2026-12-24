/**
 * Where the nozzle is over the plate, worked out from the orders sent.
 *
 * The cloud never says where the axes are: it only takes orders. So the place is
 * unknown until the printer goes home, follows each order from there, and is
 * forgotten whenever something else may have moved the axes (a print, the bed
 * check, loose motors, the printer switched off).
 */

import { useSyncExternalStore } from "react";
import type { MoveAxis, MoveDirection } from "../cloudApi";

/** Width, depth and height of the print volume, in mm. */
export type Volume = readonly [number, number, number];
export type Spot = readonly [number, number];

export interface HeadPlace {
  /** Millimeters from the front-left corner of the plate; null while unknown. */
  xy: Spot | null;
  /** Nozzle height over the plate; null while unknown. */
  z: number | null;
  /** The last order was this homing: a correction now also tells where this printer's home is. */
  justHomed: "xy" | "z" | null;
}

/** Where this printer stops after each homing, learned from the person's corrections. */
export interface HomeSpots {
  xy?: Spot;
  z?: Spot;
}

export const UNKNOWN: HeadPlace = { xy: null, z: null, justHomed: null };

const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);

/**
 * How much of a move fits inside the print volume, in whole mm (the printer takes
 * no fractions). The whole step while the place is unknown; 0 at the edge.
 */
export function reach(place: HeadPlace, axis: Exclude<MoveAxis, "xy">, direction: MoveDirection, stepMm: number, volume: Volume | null): number {
  if (!volume) return stepMm;
  const at = axis === "z" ? place.z : (place.xy?.[axis === "x" ? 0 : 1] ?? null);
  if (at === null) return stepMm;
  const max = volume[axis === "x" ? 0 : axis === "y" ? 1 : 2];
  const room = direction === "positive" ? max - at : at;
  return Math.max(0, Math.min(stepMm, Math.floor(room)));
}

/** The place after an order the printer accepted. */
export function afterMove(
  place: HeadPlace,
  axis: MoveAxis,
  direction: MoveDirection,
  distanceMm: number,
  volume: Volume | null,
  homes: HomeSpots = {},
): HeadPlace {
  if (!volume) return UNKNOWN;
  if (direction === "home") {
    if (axis === "z") return { xy: homes.z ?? place.xy, z: 0, justHomed: "z" };
    if (axis === "xy") return { ...place, xy: homes.xy ?? [0, 0], justHomed: "xy" };
    // One axis alone goes to its own zero; the other keeps its place, known or not.
    const xy: Spot | null = place.xy && (axis === "x" ? [0, place.xy[1]] : [place.xy[0], 0]);
    return { ...place, xy, justHomed: null };
  }
  const by = direction === "positive" ? distanceMm : -distanceMm;
  if (axis === "z") return { ...place, z: place.z === null ? null : clamp(place.z + by, volume[2]), justHomed: null };
  if (axis === "xy" || !place.xy) return { ...place, justHomed: null };
  const [x, y] = place.xy;
  return { ...place, xy: axis === "x" ? [clamp(x + by, volume[0]), y] : [x, clamp(y + by, volume[1])], justHomed: null };
}

/** The person says where the nozzle really is. */
export function corrected(place: HeadPlace, xy: Spot, homes: HomeSpots): { place: HeadPlace; homes: HomeSpots } {
  return { place: { ...place, xy }, homes: place.justHomed ? { ...homes, [place.justHomed]: xy } : homes };
}

const homesKey = (printerId: number) => `brixell.printer.homeSpots.${printerId}`;

const isSpot = (v: unknown): v is Spot => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n));

export function loadHomes(printerId: number): HomeSpots {
  try {
    const raw = JSON.parse(localStorage.getItem(homesKey(printerId)) ?? "{}") as { xy?: unknown; z?: unknown } | null;
    return { ...(isSpot(raw?.xy) && { xy: raw.xy }), ...(isSpot(raw?.z) && { z: raw.z }) };
  } catch {
    return {};
  }
}

export function saveHomes(printerId: number, homes: HomeSpots): void {
  try {
    localStorage.setItem(homesKey(printerId), JSON.stringify(homes));
  } catch {
    // Storage blocked: the correction still holds for this session.
  }
}

/** The place, and the last print known when it was worked out. */
interface Kept {
  place: HeadPlace;
  projectId: number | null;
}

// Outside React, so going to the slicer and back doesn't lose the place.
const kept = new Map<number, Kept>();
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function changed() {
  for (const cb of listeners) cb();
}

export function keptPlace(printerId: number): HeadPlace {
  return kept.get(printerId)?.place ?? UNKNOWN;
}

export function keepPlace(printerId: number, place: HeadPlace, projectId: number | null): void {
  kept.set(printerId, { place, projectId });
  changed();
}

export function forgetPlace(printerId: number): void {
  if (kept.delete(printerId)) changed();
}

/** The place of this printer's nozzle, redrawn when it changes. */
export function usePlace(printerId: number | null): HeadPlace {
  return useSyncExternalStore(subscribe, () => (printerId === null ? UNKNOWN : keptPlace(printerId)));
}

/**
 * Drops the place when the printer may have moved on its own: it is off, it is
 * printing, or it printed something since (the app may not have been looking).
 */
export function checkPlace(printerId: number, now: { online: boolean; printing: boolean; projectId: number | null }): void {
  const k = kept.get(printerId);
  if (k && (!now.online || now.printing || now.projectId !== k.projectId)) forgetPlace(printerId);
}
