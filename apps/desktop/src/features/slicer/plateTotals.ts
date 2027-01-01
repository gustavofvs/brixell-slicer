import { bedOf, partsOnPlate } from "./geometry";
import { allPlates, allSlices, type SlicerState } from "./state";
import type { AppError } from "./types";

export interface PlateTotal {
  /** Index of the plate. */
  plate: number;
  /** "stale": something changed after it was sliced, so its numbers don't count. */
  status: "ready" | "stale" | "waiting" | "slicing" | "failed";
  error?: AppError;
  seconds: number;
  grams: number;
  cost: number;
  /** Parts that don't fit on the plate and stay out of the slice. */
  left: number;
}

export interface ProjectTotals {
  /** Every plate with parts on it. */
  rows: PlateTotal[];
  ready: number;
  /** Every one of those plates is sliced and up to date. */
  complete: boolean;
  seconds: number;
  grams: number;
  cost: number;
  /** What each filament of the project spends, by slot. */
  gramsPerSlot: number[];
}

type Parts = Pick<SlicerState, "plates" | "objects" | "plate" | "slice" | "plateSlices" | "setup">;

/** What the whole project takes to print: the plates that are sliced and up to date, added up. */
export function projectTotals(s: Parts): ProjectTotals {
  const slices = allSlices(s);
  const gramsPerSlot: number[] = [];
  const rows = allPlates(s).flatMap((objects, plate): PlateTotal[] => {
    if (objects.length === 0) return [];
    const left = s.setup ? partsOnPlate(objects, bedOf(s.setup.machine), s.setup.machine.maxHeight).outside.length : 0;
    const row: PlateTotal = { plate, status: "waiting", seconds: 0, grams: 0, cost: 0, left };
    const slice = slices[plate];
    if (slice?.status === "slicing") return [{ ...row, status: "slicing" }];
    if (slice?.status === "error") return [{ ...row, status: "failed", error: slice.error }];
    if (slice?.status !== "done") return [row];
    if (slice.stale) return [{ ...row, status: "stale" }];
    const { summary, cost } = slice.result;
    summary.gramsPerFilament.forEach((g, i) => (gramsPerSlot[i] = (gramsPerSlot[i] ?? 0) + g));
    return [{ ...row, status: "ready", seconds: summary.printSeconds, grams: summary.gramsPerFilament.reduce((a, b) => a + b, 0), cost: cost.total }];
  });
  const sum = (of: (r: PlateTotal) => number) => rows.reduce((total, r) => total + of(r), 0);
  const ready = rows.filter((r) => r.status === "ready").length;
  return { rows, ready, complete: rows.length > 0 && ready === rows.length, seconds: sum((r) => r.seconds), grams: sum((r) => r.grams), cost: sum((r) => r.cost), gramsPerSlot: Array.from(gramsPerSlot, (g) => g ?? 0) };
}
