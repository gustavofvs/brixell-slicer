import type { CloudJob, PrinterDetail } from "./cloudApi";

/** What the printer does between accepting a job and laying the first line, in order. */
export const PREP_STAGES = ["downloading", "checking", "heating", "levelling", "nozzle"] as const;
export type PrepStage = (typeof PREP_STAGES)[number];

export interface PrepView {
  /** Null when neither the cloud nor the temperatures tell. */
  stage: PrepStage | null;
  /** The cloud sent a code without a public meaning, so the temperatures decided. */
  inferred: boolean;
  statusCode: number | null;
  /** Finished stages the app watched; seconds are null when it missed the start or the end. */
  done: Partial<Record<PrepStage, number | null>>;
  /** Seconds left, null when there is nothing to base it on. */
  stageLeft: number | null;
  totalLeft: number | null;
}

interface Run {
  stages: Partial<Record<PrepStage, number>>;
  total: number | null;
}

interface Sample {
  at: number;
  nozzle: number | null;
  bed: number | null;
}

interface Live {
  projectId: number;
  startedAt: number;
  /** The app was already watching when it began; without it a duration would be too short. */
  startKnown: boolean;
  stage: PrepStage | null;
  stageAt: number;
  stageKnown: boolean;
  done: Partial<Record<PrepStage, number | null>>;
  samples: Sample[];
}

/** The first key held times that ended when the nozzle got hot, minutes before the first line. */
export const PREP_HISTORY_KEY = "brixell.printer.prepRuns2";
const MAX_RUNS = 5;
/** Longer than this between two readings and the moment a stage changed is unknown. */
const MAX_GAP_MS = 25_000;
/** The Kobra probes the bed with the nozzle near 140°, too cold to print any filament. */
const STANDBY_MAX = 170;
const SAMPLE_WINDOW_MS = 40_000;

const live = new Map<number, Live>();
const lastSeen = new Map<number, number>();

export function resetPrepTracking(): void {
  live.clear();
  lastSeen.clear();
}

/**
 * The cloud uses status codes it never published for some steps before the print, and can already
 * say "printing" minutes before the first layer, while it probes, heats and purges. The printer being
 * busy settles the first; the layer count settles the second.
 */
export function settleJob(job: CloudJob | null, detail: PrinterDetail | null): CloudJob | null {
  if (!job || !detail || job.printerId !== detail.printer.id || !detail.printer.busy) return job;
  const started = job.currentLayer !== null ? job.currentLayer > 0 : job.progress > 0;
  if (job.state === "unknown") return { ...job, state: started ? "printing" : "preparing" };
  if (job.state === "printing" && job.currentLayer === 0 && job.progress === 0) return { ...job, state: "preparing" };
  return job;
}

function targets(job: CloudJob, detail: PrinterDetail) {
  const temps = detail.temperatures;
  // The printer's own target is what it heats to now; the job's is the one of the print.
  return { nozzle: temps.targetNozzle || job.targetNozzleTemp || 0, bed: temps.targetBed || job.targetBedTemp || 0 };
}

function readStage(job: CloudJob, detail: PrinterDetail, levelled: boolean): { stage: PrepStage | null; inferred: boolean } {
  const target = targets(job, detail);
  switch (job.stage) {
    case "downloading":
    case "heating":
      return { stage: job.stage, inferred: false };
    case "homing":
    case "levelling":
    case "calibrating":
    case "inspecting":
      return { stage: "levelling", inferred: false };
    case "cleaning":
    case "changingFilament":
      return { stage: "nozzle", inferred: false };
  }
  switch (job.statusCode) {
    case 4:
      return { stage: "downloading", inferred: false };
    case 5:
    case 7:
      return { stage: "checking", inferred: false };
    case 6:
      return { stage: levelled && target.nozzle > STANDBY_MAX ? "nozzle" : "heating", inferred: false };
    case 9:
      return { stage: "levelling", inferred: false };
  }
  const { nozzle, bed } = detail.temperatures;
  if (nozzle === null || target.nozzle === 0) return { stage: null, inferred: true };
  const bedCold = bed !== null && bed < target.bed - 3;
  const nozzleCold = nozzle < target.nozzle - 5;
  if (levelled && target.nozzle > STANDBY_MAX) return { stage: "nozzle", inferred: true };
  if (bedCold || nozzleCold) return { stage: "heating", inferred: true };
  return { stage: target.nozzle <= STANDBY_MAX ? "levelling" : "nozzle", inferred: true };
}

function loadAll(): Record<string, Run[]> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREP_HISTORY_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Run[]>) : {};
  } catch {
    return {};
  }
}

function loadRuns(printerId: number): Run[] {
  const runs = loadAll()[String(printerId)];
  return Array.isArray(runs) ? runs.filter((r) => r && typeof r.stages === "object" && r.stages !== null) : [];
}

function saveRun(printerId: number, run: Run): void {
  try {
    const all = loadAll();
    all[String(printerId)] = [...loadRuns(printerId), run].slice(-MAX_RUNS);
    localStorage.setItem(PREP_HISTORY_KEY, JSON.stringify(all));
  } catch {
    // Storage blocked: the next print just starts without a learned time.
  }
}

function median(values: (number | null | undefined)[]): number | null {
  const list = values.filter((v): v is number => typeof v === "number" && v > 0).sort((a, b) => a - b);
  if (list.length === 0) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid]! : (list[mid - 1]! + list[mid]!) / 2;
}

function closeStage(run: Live, now: number): void {
  if (!run.stage) return;
  const before = run.done[run.stage];
  run.done[run.stage] = run.stageKnown && before !== null ? (before ?? 0) + (now - run.stageAt) / 1000 : null;
}

/** Time to reach the targets at the speed the temperatures are rising right now. */
function heatingLeft(samples: Sample[], target: { nozzle: number; bed: number }): number | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.at - first.at < 8_000) return null;
  const seconds = (last.at - first.at) / 1000;
  const left = (from: number | null, to: number | null, goal: number, slack: number): number | null => {
    if (to === null || goal === 0 || to >= goal - slack) return 0;
    if (from === null || to <= from) return null;
    return (goal - to) / ((to - from) / seconds);
  };
  const nozzle = left(first.nozzle, last.nozzle, target.nozzle, 5);
  const bed = left(first.bed, last.bed, target.bed, 3);
  if (nozzle === null || bed === null) return null;
  return Math.max(nozzle, bed) || null;
}

/** Called with every reading of the printer: follows the stages and learns how long each one takes. */
export function trackPrep(job: CloudJob | null, detail: PrinterDetail, now: number): PrepView | null {
  const id = detail.printer.id;
  const seen = lastSeen.get(id);
  const watched = seen !== undefined && now - seen <= MAX_GAP_MS;
  lastSeen.set(id, now);
  let run = live.get(id);

  if (job?.state !== "preparing") {
    if (run && job?.state === "printing" && job.projectId === run.projectId && watched) {
      closeStage(run, now);
      const stages = Object.fromEntries(Object.entries(run.done).filter(([, v]) => typeof v === "number"));
      if (Object.keys(stages).length > 0) saveRun(id, { stages, total: run.startKnown ? (now - run.startedAt) / 1000 : null });
    }
    live.delete(id);
    return null;
  }

  if (!run || run.projectId !== job.projectId) {
    run = { projectId: job.projectId, startedAt: now, startKnown: watched, stage: null, stageAt: now, stageKnown: watched, done: {}, samples: [] };
    live.set(id, run);
  } else if (!watched) {
    run.stageKnown = false;
    run.samples = [];
  }

  const levelled = run.stage === "levelling" || run.stage === "nozzle" || "levelling" in run.done;
  const read = readStage(job, detail, levelled);
  let stage = read.stage;
  // A guess never walks back: a small temperature drop while probing is not a new heating stage.
  if (read.inferred && run.stage && (!stage || PREP_STAGES.indexOf(stage) < PREP_STAGES.indexOf(run.stage))) stage = run.stage;
  if (stage !== run.stage) {
    closeStage(run, now);
    const first = run.stage === null;
    run.stage = stage;
    run.stageKnown = watched && (!first || run.startKnown);
    run.stageAt = now;
    run.samples = [];
  }

  run.samples = [...run.samples.filter((s) => now - s.at <= SAMPLE_WINDOW_MS), { at: now, nozzle: detail.temperatures.nozzle, bed: detail.temperatures.bed }];

  const runs = loadRuns(id);
  const minus = (usual: number | null, since: number, known: boolean) => {
    const left = usual !== null && known ? usual - (now - since) / 1000 : 0;
    return left > 0 ? left : null;
  };
  const usualLeft = stage ? minus(median(runs.map((r) => r.stages[stage])), run.stageAt, run.stageKnown) : null;
  const rising = stage === "heating" ? heatingLeft(run.samples, targets(job, detail)) : null;
  // Purging follows the last heating, so only the learned time covers the nozzle stage.
  const stageLeft = rising ?? usualLeft;
  const total = minus(median(runs.map((r) => r.total)), run.startedAt, run.startKnown);
  const done = { ...run.done };
  if (stage) delete done[stage];

  return {
    stage,
    inferred: read.inferred,
    statusCode: job.statusCode,
    done,
    stageLeft,
    totalLeft: total === null ? null : Math.max(total, stageLeft ?? 0),
  };
}
