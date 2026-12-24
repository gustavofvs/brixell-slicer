import { TASTES, type Purpose, type Taste } from "../slicer/guide/recipe";
import type { PrintRecord, Problem } from "./prints";

/** What Brix changes after a complaint. `gap` goes both ways: supports closer to the part or farther from it. */
export const AXES = ["grip", "layer", "wall", "gap", "top", "strength"] as const;
export type Axis = (typeof AXES)[number];
/** How many steps each one is from where Brix starts. */
export type Levels = Partial<Record<Axis, number>>;

/** `strings` and `other` are kept but change nothing: the settings of a print do not solve them. */
const MOVES: Partial<Record<Problem, { axis: Axis; by: 1 | -1 }>> = {
  loose: { axis: "grip", by: 1 },
  layers: { axis: "layer", by: 1 },
  rough: { axis: "wall", by: 1 },
  stuck: { axis: "gap", by: 1 },
  droop: { axis: "gap", by: -1 },
  top: { axis: "top", by: 1 },
  weak: { axis: "strength", by: 1 },
};

/** Past these steps, another try is a guess. One finer layer is already the next quality the person can pick. */
const LIMIT: Record<Axis, number> = { grip: 2, layer: 1, wall: 2, gap: 2, top: 2, strength: 2 };

export const axisOf = (problem: Problem): Axis | null => MOVES[problem]?.axis ?? null;
export const problemsOf = (axis: Axis): Problem[] => (Object.keys(MOVES) as Problem[]).filter((p) => MOVES[p]!.axis === axis);

/** The next print, as far as learning goes. */
export interface Occasion {
  machine: string;
  materials: readonly string[];
  purpose: Purpose;
  taste: Taste;
  lowAdhesion: boolean;
}

/** Whether what happened in one print says something about the other, for this kind of problem. */
function applies(axis: Axis, r: PrintRecord, to: Occasion): boolean {
  if (r.machine !== to.machine) return false;
  // Whoever sees the layers in one quality wants the prettier ones finer too, or they would come out the same.
  if (axis === "layer") return TASTES.indexOf(to.taste) >= TASTES.indexOf(r.taste);
  if (axis === "strength") return r.purpose === to.purpose;
  if (!r.materials.some((m) => to.materials.includes(m))) return false;
  // A part standing on a thin foot coming loose says nothing about a wide one.
  return axis !== "grip" || !r.lowAdhesion || to.lowAdhesion;
}

const answered = (prints: readonly PrintRecord[]) => prints.filter((r) => r.answer && !r.own).sort((a, b) => a.answer!.at - b.answer!.at);

/**
 * One step per complaint, counted from what that print already had: two prints
 * of the same batch with the same flaw are one step, not two.
 */
export function levelsFor(prints: readonly PrintRecord[], to: Occasion): Levels {
  const levels: Levels = {};
  for (const r of answered(prints)) {
    for (const problem of r.answer!.problems) {
      const move = MOVES[problem];
      if (!move || !applies(move.axis, r, to)) continue;
      const now = levels[move.axis] ?? 0;
      const next = (r.learned[move.axis] ?? 0) + move.by;
      const level = move.by > 0 ? Math.max(now, next) : Math.min(now, next);
      levels[move.axis] = Math.max(-LIMIT[move.axis], Math.min(LIMIT[move.axis], level));
    }
  }
  for (const axis of AXES) if (!levels[axis]) delete levels[axis];
  return levels;
}

/** The complaint repeats although Brix already went as far as he goes. */
export function atLimit(r: PrintRecord, problem: Problem): boolean {
  const move = MOVES[problem];
  return !!move && Math.abs(r.learned[move.axis] ?? 0) >= LIMIT[move.axis] && Math.sign(r.learned[move.axis]!) === move.by;
}

/** One line of "what Brix learned", for the settings page. */
export interface Lesson {
  key: string;
  axis: Axis;
  level: number;
  machine: string;
  /** What it is valid for besides the printer. */
  material: string | null;
  taste: Taste | null;
  purpose: Purpose | null;
  /** Only for parts that rest on little of the plate. */
  lowOnly: boolean;
  /** The prints it came from. */
  prints: string[];
}

/** Everything in effect now, one line for each thing it is valid for. */
export function lessonsOf(prints: readonly PrintRecord[]): Lesson[] {
  const out = new Map<string, Lesson>();
  for (const r of answered(prints)) {
    for (const problem of r.answer!.problems) {
      const axis = axisOf(problem);
      if (!axis) continue;
      const materials = axis === "layer" || axis === "strength" ? [null] : r.materials;
      for (const material of materials) {
        const taste = axis === "layer" ? r.taste : null;
        const purpose = axis === "strength" ? r.purpose : null;
        const lowOnly = axis === "grip" && r.lowAdhesion;
        const key = [axis, r.machine, material, taste, purpose, lowOnly].join("|");
        const known = out.get(key);
        if (known) {
          known.prints.push(r.id);
          continue;
        }
        const to: Occasion = { machine: r.machine, materials: material ? [material] : [], taste: r.taste, purpose: r.purpose, lowAdhesion: lowOnly };
        const level = levelsFor(prints, to)[axis] ?? 0;
        out.set(key, { key, axis, level, machine: r.machine, material, taste, purpose, lowOnly, prints: [r.id] });
      }
    }
  }
  return [...out.values()].filter((l) => l.level !== 0);
}
