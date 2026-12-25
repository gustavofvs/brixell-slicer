import { useSyncExternalStore } from "react";
import { settleCalibration } from "../learn/prints";
import { calibrationHeight, calibrationLevels, CALIBRATIONS, currentValue, type CalibrationKind, type CalibrationLevel, type Sweep } from "./calibration";
import type { FilamentInfo } from "./types";

/** A test put on the plate: what is printed at each level, kept until the person says which came out best. */
export interface CalibrationRun {
  id: string;
  kind: CalibrationKind;
  machine: string;
  filament: string;
  slot: number;
  color: string;
  levels: CalibrationLevel[];
  height: number;
  sweep: Sweep;
  /** What the filament used when it was printed; the flow levels count from it. */
  before?: number;
  at: number;
  answer: { value: number; filament: string; at: number } | null;
}

const KEY = "brixell.calibration.runs";
const KEEP = 60;
/** A test left unanswered this long was thrown away. */
const FORGOTTEN = 14 * 24 * 3_600_000;

const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

const isRun = (v: unknown): v is CalibrationRun => {
  const r = v as Partial<CalibrationRun> | null;
  return (
    !!r &&
    typeof r.id === "string" &&
    CALIBRATIONS.includes(r.kind as CalibrationKind) &&
    typeof r.machine === "string" &&
    typeof r.filament === "string" &&
    typeof r.at === "number" &&
    typeof r.sweep === "object" &&
    r.sweep !== null &&
    Array.isArray(r.levels) &&
    r.levels.length > 0 &&
    r.levels.every((l) => typeof l?.value === "number" && typeof l.from === "number" && typeof l.label === "string") &&
    (r.answer === null || typeof r.answer?.value === "number")
  );
};

let cached: { raw: string | null; runs: CalibrationRun[] } = { raw: null, runs: [] };

/** Every test, oldest first. */
export function allRuns(): CalibrationRun[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Storage blocked: nothing is remembered.
  }
  if (raw !== cached.raw) {
    let runs: CalibrationRun[] = [];
    try {
      const list: unknown = JSON.parse(raw ?? "[]");
      if (Array.isArray(list)) runs = list.filter(isRun);
    } catch {
      // Damaged: start over.
    }
    cached = { raw, runs };
  }
  return cached.runs;
}

function save(runs: CalibrationRun[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs.slice(-KEEP)));
  } catch {
    // Storage blocked or full: the test still prints, but the app will not ask about it.
  }
  tell();
}

export function useRuns(): CalibrationRun[] {
  return useSyncExternalStore(subscribe, allRuns, allRuns);
}

/** Tests still to be read, the newest first. */
export function waitingRuns(runs: readonly CalibrationRun[], now = Date.now()): CalibrationRun[] {
  return runs.filter((r) => !r.answer && now - r.at < FORGOTTEN).reverse();
}

/** The last answer of a test for this filament. */
export function lastAnswer(runs: readonly CalibrationRun[], kind: CalibrationKind, filament: string, machine: string): number | undefined {
  return runs.filter((r) => r.kind === kind && r.machine === machine && r.answer?.filament === filament).at(-1)?.answer?.value;
}

export function newRun(kind: CalibrationKind, sweep: Sweep, machine: string, filament: FilamentInfo, slot: number, color: string): CalibrationRun {
  const levels = calibrationLevels(kind, sweep);
  const before = currentValue(kind, filament);
  return {
    id: crypto.randomUUID(),
    kind,
    machine,
    filament: filament.name,
    slot,
    color,
    levels,
    height: calibrationHeight(kind, levels.length),
    sweep,
    ...(before === undefined ? {} : { before }),
    at: Date.now(),
    answer: null,
  };
}

/** Keeps a test; the same one waiting for this filament makes room for it. */
export function keepRun(run: CalibrationRun) {
  const again = (r: CalibrationRun) => !r.answer && r.kind === run.kind && r.filament === run.filament && r.machine === run.machine;
  for (const r of allRuns().filter(again)) settleCalibration(r.id);
  save([...allRuns().filter((r) => !again(r)), run]);
}

export function answerRun(id: string, value: number, filament: string, now = Date.now()) {
  save(allRuns().map((r) => (r.id === id ? { ...r, answer: { value, filament, at: now } } : r)));
  settleCalibration(id);
}

/** Takes an answer back: the test waits for another one. */
export function reopenRun(id: string) {
  save(allRuns().map((r) => (r.id === id ? { ...r, answer: null } : r)));
}

export function forgetRun(id: string) {
  save(allRuns().filter((r) => r.id !== id));
  settleCalibration(id);
}

/** The calibration window, while it is open. */
export interface CalibrationRequest {
  /** Straight to this test. */
  kind?: CalibrationKind;
  /** Straight to reading this print. */
  run?: string;
}

let request: CalibrationRequest | null = null;

export function openCalibration(wanted: CalibrationRequest = {}) {
  request = wanted;
  tell();
}

export function closeCalibration() {
  if (!request) return;
  request = null;
  tell();
}

export function useCalibrationRequest(): CalibrationRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => request,
    () => null,
  );
}
