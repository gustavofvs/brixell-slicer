import { useSyncExternalStore } from "react";
import type { Purpose, Taste } from "../slicer/guide/recipe";
import type { Levels } from "./adjust";
import { deletePhoto } from "./photos";

/** What can go wrong with a print, in the words of who is holding the part. */
export const PROBLEMS = ["loose", "layers", "rough", "droop", "stuck", "top", "weak", "strings", "other"] as const;
export type Problem = (typeof PROBLEMS)[number];

/** How a print was made: everything the next one needs to be compared with it. */
export interface PrintMade {
  name: string;
  machine: string;
  materials: string[];
  purpose: Purpose;
  taste: Taste;
  /** It rested on little of the plate, so it already had a wide brim. */
  lowAdhesion: boolean;
  /** Adjustments learned before that were already in it. */
  learned: Levels;
  printSeconds: number;
}

export interface PrintRecord extends PrintMade {
  id: string;
  sentAt: number;
  /** null when the G-code was saved to a file: nobody tells the app when that print ends. */
  printerId: number | null;
  /** The printer's last job before this one, to tell two prints with the same name apart. */
  jobBefore: number | null;
  job: number | null;
  /** `ended`: over as far as the app can tell. Only `finished` and `cancelled` come from the printer. */
  state: "printing" | "finished" | "cancelled" | "ended";
  endedAt: number | null;
  /** Do not ask again before this. */
  askAfter: number;
  putOff: number;
  answer: { ok: boolean; problems: Problem[]; at: number } | null;
  photo: boolean;
}

const KEY = "brixell.learn.prints";
/** Enough for months of prints; the oldest leave first, with their photos. */
const KEEP = 200;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Older than this, nobody remembers how the part came out. */
const FORGOTTEN = 14 * DAY;

const listeners = new Set<() => void>();
let cached: { raw: string | null; prints: PrintRecord[] } = { raw: null, prints: [] };

const isRecord = (v: unknown): v is PrintRecord => {
  const r = v as Partial<PrintRecord> | null;
  return (
    !!r &&
    typeof r.id === "string" &&
    typeof r.name === "string" &&
    typeof r.machine === "string" &&
    typeof r.sentAt === "number" &&
    Array.isArray(r.materials) &&
    typeof r.learned === "object" &&
    r.learned !== null &&
    (r.answer === null || Array.isArray(r.answer?.problems))
  );
};

/** Every print Brix configured, oldest first. */
export function allPrints(): PrintRecord[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    // Storage blocked: nothing is remembered.
  }
  if (raw !== cached.raw) {
    let prints: PrintRecord[] = [];
    try {
      const list: unknown = JSON.parse(raw ?? "[]");
      if (Array.isArray(list)) prints = list.filter(isRecord);
    } catch {
      // Damaged: start over instead of failing to open.
    }
    cached = { raw, prints };
  }
  return cached.prints;
}

function save(prints: PrintRecord[]) {
  const kept = prints.slice(-KEEP);
  for (const gone of prints.slice(0, -KEEP)) if (gone.photo) void deletePhoto(gone.id);
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Storage blocked or full: this print is not remembered.
  }
  for (const listener of listeners) listener();
}

function change(id: string, patch: (r: PrintRecord) => Partial<PrintRecord>) {
  save(allPrints().map((r) => (r.id === id ? { ...r, ...patch(r) } : r)));
}

export function usePrints(): PrintRecord[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    allPrints,
    allPrints,
  );
}

/** Recipes on the plate by their G-code. A print of anything else was not Brix's choice, and he learns nothing from it. */
const chosen = new Map<string, PrintMade>();

export function noteChoice(gcode: string, made: PrintMade) {
  chosen.set(gcode, made);
}

/** A G-code went to a printer (`printerId`) or to a file (null). */
export function notePrint(gcode: string | undefined, printerId: number | null, jobBefore: number | null = null, now = Date.now()) {
  const made = gcode === undefined ? undefined : chosen.get(gcode);
  if (!made) return;
  const ends = now + made.printSeconds * 1000;
  const record: PrintRecord = {
    ...made,
    id: crypto.randomUUID(),
    sentAt: now,
    printerId,
    jobBefore,
    job: null,
    state: "printing",
    endedAt: null,
    // With no printer to say so, wait for the print's own time and one hour to get to it.
    askAfter: printerId === null ? ends + HOUR : now,
    putOff: 0,
    answer: null,
    photo: false,
  };
  const before = allPrints()
    // Saving the same file again is still the same print.
    .filter((r) => !(printerId === null && r.printerId === null && r.state === "printing" && r.name === made.name))
    // A printer makes one thing at a time: what was on it is over.
    .map((r) => (printerId !== null && r.printerId === printerId && r.state === "printing" ? { ...r, state: "ended" as const, endedAt: now } : r));
  save([...before, record]);
}

/** The printer's names lose odd characters and long endings on the way, and gain or lose `.gcode`. */
export const plainName = (name: string) =>
  (name.split(/[\\/]/).pop() ?? "")
    .toLowerCase()
    .replace(/(\.gcode|\.3mf)+$/, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .slice(0, 40);

export interface JobSeen {
  projectId: number;
  name: string;
  state: string;
}

/** Compares the printer's most recent job with the print being followed there. */
export function noteJob(printerId: number, job: JobSeen | null, now = Date.now()) {
  const r = allPrints().find((x) => x.printerId === printerId && x.state === "printing");
  if (!r) return;
  const over = (state: PrintRecord["state"], extra: Partial<PrintRecord> = {}) => change(r.id, () => ({ ...extra, state, endedAt: now }));
  const isIt = job !== null && (r.job === null ? job.projectId !== r.jobBefore && plainName(job.name) === plainName(r.name) : job.projectId === r.job);
  if (isIt) {
    if (job.state === "finished" || job.state === "cancelled") over(job.state, { job: job.projectId });
    else if (r.job === null) change(r.id, () => ({ job: job.projectId }));
  } else if (r.job !== null ? job !== null : now > r.sentAt + r.printSeconds * 1000 + DAY) {
    // Another job took its place, or it never showed up: over, without knowing how.
    over("ended");
  }
}

/** The print to ask about now, if any. */
export function printToAsk(prints: readonly PrintRecord[], now: number): PrintRecord | null {
  return (
    prints.find((r) => {
      if (r.answer || now < r.askAfter) return false;
      if (r.state === "printing" && r.printerId !== null) return false;
      return now - Math.max(r.endedAt ?? r.sentAt + r.printSeconds * 1000, r.askAfter) < FORGOTTEN;
    }) ?? null
  );
}

export function answerPrint(id: string, ok: boolean, problems: Problem[], now = Date.now()) {
  change(id, (r) => ({ answer: { ok, problems: ok ? [] : problems, at: now }, state: r.state === "printing" ? "ended" : r.state, endedAt: r.endedAt ?? now }));
}

/** "Not now": once more tomorrow, then never again. */
export function putOff(id: string, now = Date.now()) {
  change(id, (r) => ({ putOff: r.putOff + 1, askAfter: r.putOff === 0 ? now + DAY : Number.MAX_SAFE_INTEGER }));
}

/** A saved G-code that has not been to the printer yet. */
export function notPrintedYet(id: string, now = Date.now()) {
  change(id, () => ({ askAfter: now + 2 * DAY }));
}

export function notePhoto(id: string, photo: boolean) {
  change(id, () => ({ photo }));
}

/** Takes these complaints out of the answers they came from; the rest of each answer stays. */
export function withdraw(ids: readonly string[], problems: readonly Problem[]) {
  save(
    allPrints().map((r) =>
      r.answer && ids.includes(r.id) ? { ...r, answer: { ...r.answer, problems: r.answer.problems.filter((p) => !problems.includes(p)) } } : r,
    ),
  );
}

export function forgetPrint(id: string) {
  const r = allPrints().find((x) => x.id === id);
  if (r?.photo) void deletePhoto(id);
  save(allPrints().filter((x) => x.id !== id));
}

export function forgetAll() {
  for (const r of allPrints()) if (r.photo) void deletePhoto(r.id);
  save([]);
}
