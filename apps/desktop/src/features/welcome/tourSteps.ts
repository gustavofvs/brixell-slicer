import type { View } from "../slicer/state";
import { STAGE_STEPS } from "./lesson";
import type { Align } from "./placement";

/** Marks what Brix points at: `data-lesson="slice"` on the element. */
export type LessonTarget = "filaments" | "process" | "slice" | "layers" | "summary" | "totals" | "send" | "tab-printer" | "tab-hub" | "tab-community" | "search" | "brix";

export type TourStepId = "name" | "plate" | "filaments" | "process" | "slice" | "layers" | "summary" | "send" | "printer" | "hub" | "community" | "search" | "home";

export interface TourStep {
  id: TourStepId;
  /** Screen the step lives on. */
  view: View;
  target?: LessonTarget;
  align?: Align;
  /** Inside a panel that scrolls: brought into sight when the step opens. */
  reveal?: LessonTarget;
  /** What must be there for the step to make sense. */
  needs?: "part" | "slice";
}

export const TOUR: readonly TourStep[] = [
  { id: "name", view: "prepare" },
  { id: "plate", view: "prepare", needs: "part" },
  { id: "filaments", view: "prepare", target: "filaments" },
  { id: "process", view: "prepare", target: "process" },
  { id: "slice", view: "prepare", target: "slice", needs: "part" },
  { id: "layers", view: "preview", target: "layers", align: "end", needs: "slice" },
  { id: "summary", view: "preview", target: "summary", align: "start", reveal: "totals", needs: "slice" },
  { id: "send", view: "preview", target: "send", needs: "slice" },
  { id: "printer", view: "printer", target: "tab-printer" },
  { id: "hub", view: "hub", target: "tab-hub" },
  { id: "community", view: "community", target: "tab-community" },
  { id: "search", view: "home", target: "search" },
  { id: "home", view: "prepare", target: "brix" },
];

/** One layer of the progress vase per step, opening included. */
export const LESSON_LAYERS = STAGE_STEPS.length + TOUR.length;

/** The next step that makes sense: without a part there is nothing to slice, without a slice nothing to preview. */
export function stepFrom(index: number, dir: 1 | -1, has: { part: boolean; slice: boolean }): number {
  for (let i = index + dir; i >= 0 && i < TOUR.length; i += dir) {
    const needs = TOUR[i]!.needs;
    if (!needs || has[needs]) return i;
  }
  return index;
}
