import { allPlates, plateMarks, sharedSetup, type SlicerState } from "./state";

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
  /** Pauses, filament changes by height, settings of its own and name, by plate. */
  marks: string;
}

type Saved = Pick<SlicerState, "objects" | "plates" | "plate" | "process" | "overrides" | "tuning" | "slots" | "flush" | "slice" | "plateSlices" | "plateSetups" | "plateNames" | "shared">;

export function projectSnapshot(s: Saved): ProjectSnapshot {
  return { plates: allPlates(s), ...sharedSetup(s), slots: s.slots, flush: s.flush, marks: JSON.stringify(plateMarks(s)) };
}

/** True when the project has parts that the last save doesn't have as they are now. */
export function hasUnsavedChanges(s: Saved, saved: ProjectSnapshot): boolean {
  const plates = allPlates(s);
  if (plates.every((p) => p.length === 0)) return false;
  const { process, overrides, tuning } = sharedSetup(s);
  if (process !== saved.process || overrides !== saved.overrides || tuning !== saved.tuning || s.slots !== saved.slots || s.flush !== saved.flush) return true;
  if (plates.length !== saved.plates.length || JSON.stringify(plateMarks(s)) !== saved.marks) return true;
  return plates.some((p, i) => {
    const before = saved.plates[i]!;
    return p.length !== before.length || p.some((o, j) => o !== before[j]);
  });
}
