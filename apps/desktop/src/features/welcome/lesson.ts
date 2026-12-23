import { useSyncExternalStore } from "react";
import { inDesktopApp } from "@/lib/tauri";

/**
 * Where the person is in the welcome lesson. "stage" is the opening (name, account,
 * printer, level, looks); "tour" walks through the real app with Brix; "closed" is everything else.
 */
export type LessonPhase = "closed" | "stage" | "tour";

export const LESSON_KEY = "brixell.lesson";
const NAME_KEY = "brixell.lesson.name";
/** Fits on a name tag on the smallest plate. */
export const NAME_MAX = 14;

export const STAGE_STEPS = ["hello", "account", "printer", "level", "look"] as const;
export type StageStep = (typeof STAGE_STEPS)[number];

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the lesson works, and shows again next launch.
  }
}

/** The lesson opens by itself once. Closed half way through the tour, it picks the tour up again. */
function firstPhase(): LessonPhase {
  if (!inDesktopApp()) return "closed";
  try {
    const saved = localStorage.getItem(LESSON_KEY);
    return saved === "done" ? "closed" : saved === "tour" ? "tour" : "stage";
  } catch {
    return "closed";
  }
}

let phase: LessonPhase | null = null;
let tourIndex = 0;
const listeners = new Set<() => void>();

const current = (): LessonPhase => (phase ??= firstPhase());

function go(next: LessonPhase, saved: string | null) {
  phase = next;
  tourIndex = 0;
  if (saved) write(LESSON_KEY, saved);
  for (const l of listeners) l();
}

/** From the beginning, on request; closing it half way does not bring it back at launch. */
export const startLesson = () => go("stage", null);
export const startTour = () => go("tour", "tour");
export const endLesson = () => go("closed", "done");
/** Back into the tour at the step where it was left. */
export function resumeTour(index: number) {
  go("tour", "tour");
  goToTourStep(index);
}

/** Tests: forget what was read from storage. */
export const resetLesson = () => {
  phase = null;
  tourIndex = 0;
};

export function goToTourStep(index: number) {
  tourIndex = index;
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const useLessonPhase = (): LessonPhase => useSyncExternalStore(subscribe, current, () => "closed");
export const useTourIndex = (): number => useSyncExternalStore(subscribe, () => tourIndex, () => 0);

export const cleanName = (raw: string): string => raw.replace(/\s+/g, " ").trimStart().slice(0, NAME_MAX);
export const lessonName = (): string => read(NAME_KEY) ?? "";
export const saveLessonName = (name: string) => write(NAME_KEY, name.trim());
