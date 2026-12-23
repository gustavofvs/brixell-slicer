/**
 * Swapping the spool by hand, on a printer with no ACE or AMS: how much work
 * the sliced plate asks of the person, and what would make it less.
 */

import { arrangeSmart, bedOf, type Footprint, partsOnPlate, type Placement } from "./geometry";
import { isEmptyPaint } from "./paint";
import type { ColorChange, PlateObject } from "./state";
import type { FilamentSwap, GcodeSummary, MachineInfo } from "./types";

export type SwapLoad = "none" | "few" | "many" | "tooMany";

/** Stops that still fit an ordinary print, and the most anyone would sit through. */
const FEW = 6;
const MANY = 20;
/** Unload, load, purge and clean the nozzle. */
const SECONDS_PER_SWAP = 180;
/** Layers so thin that the part may let go of the bed while it waits. */
const THIN_LAYERS = 3;

export function swapLoad(count: number): SwapLoad {
  if (count === 0) return "none";
  if (count <= FEW) return "few";
  return count <= MANY ? "many" : "tooMany";
}

export function handSeconds(count: number): number {
  return count * SECONDS_PER_SWAP;
}

/** Slot (from 1) to load before the print starts. */
export function firstSlot(summary: Pick<GcodeSummary, "swaps" | "gramsPerFilament">): number {
  const first = summary.swaps?.[0];
  if (first) return first.from;
  return (
    Math.max(
      0,
      summary.gramsPerFilament.findIndex((g) => g > 0),
    ) + 1
  );
}

export function hasEarlySwap(swaps: readonly FilamentSwap[]): boolean {
  return swaps.some((s) => s.layer > 0 && s.layer < THIN_LAYERS);
}

export interface OneByOnePlan {
  swaps: number;
  /** Where the parts go so the head clears them; empty when they already have the room. */
  places: { id: number; placement: Placement; footprint: Footprint }[];
}

/** Room for a brim on both parts, when the bed has it, and the least the head takes. */
const SPARE_MM = [12, 2];

/**
 * How to print whole parts one after the other with fewer swaps, or null when
 * that saves none or cannot be done: a single part, parts that already mix
 * colors themselves, parts too tall for the head to pass over, or no room to
 * spread them. The parts go up by height, as the engine orders them.
 */
export function oneByOnePlan(
  objects: readonly PlateObject[],
  colors: readonly ColorChange[],
  now: number,
  machine: Pick<MachineInfo, "bedSize" | "blocked" | "maxHeight" | "headRadius" | "headHeight">,
): OneByOnePlan | null {
  const { inside: parts } = partsOnPlate(
    objects.filter((o) => o.printable !== false),
    bedOf(machine),
    machine.maxHeight,
  );
  if (parts.length < 2 || colors.length > 0) return null;
  if (parts.some((o) => !isEmptyPaint(o.paint) || (o.volumes?.length ?? 0) > 0)) return null;
  const order = [...parts].sort((a, b) => a.footprint.height - b.footprint.height);
  const swaps = order.filter((o, i) => i > 0 && o.filament !== order[i - 1]!.filament).length;
  if (swaps >= now || order.at(-2)!.footprint.height > (machine.headHeight ?? 40)) return null;
  const radius = machine.headRadius ?? 40;
  if (apart(parts, radius)) return { swaps, places: [] };
  for (const spare of SPARE_MM) {
    const places = arrangeSmart(parts, bedOf(machine), radius + spare);
    if (partsOnPlate(places, bedOf(machine), machine.maxHeight).outside.length === 0) return { swaps, places };
  }
  return null;
}

function apart(parts: readonly PlateObject[], gap: number): boolean {
  const boxes = parts.map(({ placement: p, footprint: f }) => [p.x + f.minX, p.x + f.maxX, p.y + f.minY, p.y + f.maxY] as const);
  return boxes.every((a, i) => boxes.slice(i + 1).every((b) => a[0] - b[1] >= gap || b[0] - a[1] >= gap || a[2] - b[3] >= gap || b[2] - a[3] >= gap));
}
