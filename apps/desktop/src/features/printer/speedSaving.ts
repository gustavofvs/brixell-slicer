/**
 * What each speed of the printer would do to the time still left of the print running now.
 *
 * Bambu Lab's four speeds have known percentages. Anycubic never published what its three do, so
 * nothing is made up for them: every time the speed changes during a print, the printer itself works
 * the time left out again, and the jump between the two says how much faster one is than the other.
 */

import { isBambu } from "./bambuApi";
import type { CloudJob } from "./cloudApi";

/** Share of the normal speed, by mode: silent, standard, sport and ludicrous. */
const BAMBU: Record<number, number> = { 1: 0.5, 2: 1, 3: 1.24, 4: 1.66 };

const KEY = "brixell.printer.speedRatios";
const KEEP = 5;
/** The printer rounds to minutes: with less than this left, one minute would already weigh too much. */
const MIN_LEFT = 30;
/** Time the printer has to work the time left out again after a change. */
const SETTLE_MS = 120_000;
/** Longer than this between two readings and the time left before the change is too old. */
const MAX_GAP_MS = 60_000;

type Reading = Pick<CloudJob, "printerId" | "projectId" | "state" | "remainingMinutes" | "speedMode">;

interface Watch {
  projectId: number;
  mode: number;
  left: number;
  at: number;
  change: { from: number; left: number; at: number } | null;
}

const watched = new Map<number, Watch>();

export function resetSpeedTracking(): void {
  watched.clear();
}

/** By printer, then "slower>faster": how the time left of the faster one compares with the slower. */
type Ratios = Record<string, Record<string, number[]>>;

function load(): Ratios {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Ratios) : {};
  } catch {
    return {};
  }
}

function save(printerId: number, from: number, to: number, ratio: number): void {
  const [pair, value] = from < to ? [`${from}>${to}`, ratio] : [`${to}>${from}`, 1 / ratio];
  // A faster speed that takes longer, or one that ends in a blink, is a bad reading.
  if (value >= 1 || value < 0.3) return;
  try {
    const every = load();
    const mine = every[String(printerId)] ?? {};
    every[String(printerId)] = { ...mine, [pair]: [...(mine[pair] ?? []), value].slice(-KEEP) };
    localStorage.setItem(KEY, JSON.stringify(every));
  } catch {
    // Storage blocked: the speeds just stay without a time.
  }
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Called with every reading of the printer. `steady` is false when part of the time left does not
 * depend on the speed (filament changes to come): that print would teach a wrong number.
 */
export function trackSpeed(job: Reading | null, now: number, steady = true): void {
  if (!job) return;
  const { printerId, projectId, speedMode: mode, remainingMinutes: left } = job;
  if (job.state !== "printing" || !steady || mode === null || left === null) {
    watched.delete(printerId);
    return;
  }
  const last = watched.get(printerId);
  if (!last || last.projectId !== projectId || now - last.at > MAX_GAP_MS) {
    watched.set(printerId, { projectId, mode, left, at: now, change: null });
    return;
  }
  let { change } = last;
  // Changed again before the time settled: neither of the two can be told apart.
  if (mode !== last.mode) change = change ? null : { from: last.mode, left: last.left, at: last.at };
  else if (change && now - change.at >= SETTLE_MS) {
    const after = left + (now - change.at) / 60_000;
    if (change.left >= MIN_LEFT && Math.abs(change.left - after) >= 2) save(printerId, change.from, mode, after / change.left);
    change = null;
  }
  watched.set(printerId, { projectId, mode, left, at: now, change });
}

/** Time in `to` for each minute in `from`; null when this printer has not shown it yet. */
function timeRatio(printerId: number, from: number, to: number): number | null {
  const mine = load()[String(printerId)] ?? {};
  const step = (a: number, b: number): number | null => {
    const seen = mine[a < b ? `${a}>${b}` : `${b}>${a}`];
    if (!Array.isArray(seen) || seen.length === 0) return null;
    return a < b ? median(seen) : 1 / median(seen);
  };
  const direct = step(from, to);
  if (direct !== null) return direct;
  if (isBambu(printerId)) return BAMBU[from] && BAMBU[to] ? BAMBU[from] / BAMBU[to] : null;
  // Silent to fast, from silent to normal and normal to fast.
  for (const via of [1, 2, 3, 4]) {
    const a = step(from, via);
    const b = step(via, to);
    if (a !== null && b !== null) return a * b;
  }
  return null;
}

/** Minutes the rest of the print gains (negative) or loses in another speed; null when unknown. */
export function minutesChange(job: Reading, mode: number): number | null {
  if (job.speedMode === null || job.remainingMinutes === null || job.remainingMinutes <= 0) return null;
  if (mode === job.speedMode) return 0;
  const ratio = timeRatio(job.printerId, job.speedMode, mode);
  if (ratio === null) return null;
  const minutes = job.remainingMinutes * (ratio - 1);
  // Past an hour the estimate is not good to the minute.
  return Math.abs(minutes) >= 60 ? Math.round(minutes / 5) * 5 : Math.round(minutes);
}
