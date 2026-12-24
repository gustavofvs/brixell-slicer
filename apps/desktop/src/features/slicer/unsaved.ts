import { allPlates, plateMarks, type SlicerState } from "./state";

/**
 * What a saved project holds, by reference. The state is never changed in
 * place, so comparing references is enough to tell whether anything that
 * goes in the file moved since the last save (or open).
 */
export interface ProjectSnapshot {
  plates: unknown[][];
  process: string;
  overrides: unknown;
  tuning: unknown;
  slots: unknown;
  flush: unknown;
  /** Pauses and filament changes by height. */
  marks: string;
}

type Saved = Pick<SlicerState, "objects" | "plates" | "plate" | "process" | "overrides" | "tuning" | "slots" | "flush" | "slice" | "plateSlices">;

export function projectSnapshot(s: Saved): ProjectSnapshot {
  return { plates: allPlates(s), process: s.process, overrides: s.overrides, tuning: s.tuning, slots: s.slots, flush: s.flush, marks: JSON.stringify(plateMarks(s)) };
}

/** True when the project has parts that the last save doesn't have as they are now. */
export function hasUnsavedChanges(s: Saved, saved: ProjectSnapshot): boolean {
  const plates = allPlates(s);
  if (plates.every((p) => p.length === 0)) return false;
  if (s.process !== saved.process || s.overrides !== saved.overrides || s.tuning !== saved.tuning || s.slots !== saved.slots || s.flush !== saved.flush) return true;
  if (plates.length !== saved.plates.length || JSON.stringify(plateMarks(s)) !== saved.marks) return true;
  return plates.some((p, i) => {
    const before = saved.plates[i]!;
    return p.length !== before.length || p.some((o, j) => o !== before[j]);
  });
}
