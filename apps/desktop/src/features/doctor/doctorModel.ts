import { useSyncExternalStore } from "react";
import type { Problem } from "../learn/prints";
import { supportlessOn } from "../slicer/advice";
import type { CalibrationKind } from "../slicer/calibration";
import type { Tuning } from "../slicer/guide/decide";
import { AUTO_SUPPORT } from "../slicer/simple";
import { effectiveValues, usedSlots, colorsOf, type SlicerState } from "../slicer/state";
import type { FilamentInfo, SettingValue } from "../slicer/types";

/** What a bad print looks like, in the order of the pictures. */
export const DEFECTS = ["loose", "strings", "top", "rough", "droop", "stuck", "weak", "shifted", "missing"] as const;
export type Defect = (typeof DEFECTS)[number];

/** One value a fix changes. With a filament, the value is that filament's. */
export interface Change {
  id: string;
  from: SettingValue | undefined;
  to: SettingValue;
  filament?: string;
}

export const STEPS = [
  "brim", "warmBed", "slowStart", "cleanPlate",
  "dry", "temperatureTest", "retractionTest",
  "moreTop", "moreInfill", "flowTest",
  "calmWall", "softWall", "steadyPrinter",
  "addSupport", "closerSupport", "moreFan", "turnPart",
  "fartherSupport",
  "moreWalls", "hotter", "layDown",
  "belts", "clearPath", "liftNozzle",
  "cleanNozzle", "freeSpool", "speedTest",
] as const;
export type StepId = (typeof STEPS)[number];

/**
 * Who solves it: `setting` changes the plate, `test` prints one to find the value,
 * `hand` is up to the person, `machine` is a fault no setting repairs.
 */
export type Step = { id: StepId } & ({ kind: "setting"; changes: Change[] } | { kind: "test"; test: CalibrationKind } | { kind: "hand" } | { kind: "machine" });

/** Likeliest cause first. */
const PLANS: Record<Defect, readonly StepId[]> = {
  loose: ["brim", "warmBed", "cleanPlate", "slowStart"],
  strings: ["dry", "temperatureTest", "retractionTest"],
  top: ["moreTop", "moreInfill", "flowTest"],
  rough: ["calmWall", "softWall", "steadyPrinter"],
  droop: ["addSupport", "closerSupport", "moreFan", "turnPart"],
  stuck: ["fartherSupport", "turnPart"],
  weak: ["moreWalls", "layDown", "moreInfill", "hotter", "dry"],
  shifted: ["belts", "clearPath", "liftNozzle"],
  missing: ["cleanNozzle", "freeSpool", "speedTest", "dry"],
};

/** The printer's fault, whatever the settings. */
export const isMachineFault = (d: Defect) => d === "shifted" || d === "missing";

/** What the person answers in "Did it come out well?" and the picture that matches. */
const OF_PROBLEM: Partial<Record<Problem, Defect>> = { loose: "loose", rough: "rough", droop: "droop", stuck: "stuck", top: "top", weak: "weak", strings: "strings" };
export const defectOf = (problem: Problem): Defect | null => OF_PROBLEM[problem] ?? null;

/** What the plate prints with now. */
export interface Patient {
  values: Record<string, SettingValue>;
  /** Settings this printer has. */
  known: ReadonlySet<string>;
  /** Filaments on the plate. */
  filaments: readonly FilamentInfo[];
  tuning: Tuning;
  /** A plugin prints without supports. */
  supportless: boolean;
}

export function patientOf(state: SlicerState): Patient {
  const { setup } = state;
  const slots = state.objects.length > 0 ? usedSlots(state.objects, colorsOf(state.slice)) : [1];
  const names = new Set(slots.map((n) => state.slots[n - 1]?.filament));
  return {
    values: effectiveValues(state),
    known: new Set(setup?.settings.map((s) => s.id)),
    filaments: setup?.filaments.filter((f) => names.has(f.name)) ?? [],
    tuning: state.tuning,
    supportless: supportlessOn(),
  };
}

const WIDEST_BRIM = 16;
const SLOWEST_START = 20;
const SLOWEST_WALL = 30;
const SOFTEST_WALL = 1000;
const MOST_TOP = 10;
const MOST_WALLS = 8;
const MOST_INFILL = 60;
const CLOSEST_SUPPORT = 0.1;
const FARTHEST_SUPPORT = 0.35;
const STEEPEST = 60;
const LIFT_MM = 0.4;

const round = (n: number, step: number) => Math.round(Math.round(n / step) * step * 1000) / 1000;

/** What one fix changes, one step from where it is now; empty when it is already at its limit or does not apply. */
function changesOf(id: StepId, p: Patient): Change[] {
  const num = (key: string) => Number(p.values[key] ?? 0);
  const set = (key: string, to: SettingValue): Change[] => (p.known.has(key) && p.values[key] !== to ? [{ id: key, from: p.values[key], to }] : []);
  /** Every filament on the plate that still has room for it. */
  const tune = (key: string, next: (now: number) => number): Change[] =>
    p.filaments.flatMap((f) => {
      const room = f.tunables?.[key];
      if (!room) return [];
      const from = p.tuning[f.name]?.[key] ?? room.value;
      const to = Math.min(room.max, Math.max(room.min, next(from)));
      return to === from ? [] : [{ id: key, from, to, filament: f.name }];
    });

  switch (id) {
    case "brim": {
      const type = p.values.brim_type;
      const outside = type === "outer_only" || type === "outer_and_inner";
      if (outside) return num("brim_width") < WIDEST_BRIM ? set("brim_width", Math.min(WIDEST_BRIM, num("brim_width") + 4)) : [];
      return p.known.has("brim_width") ? [...set("brim_type", "outer_only"), ...set("brim_width", Math.max(5, num("brim_width")))] : [];
    }
    case "warmBed":
      return [...tune("hot_plate_temp_initial_layer", (now) => now + 5), ...tune("hot_plate_temp", (now) => now + 5)];
    case "slowStart":
      return num("initial_layer_speed") > SLOWEST_START ? set("initial_layer_speed", Math.max(SLOWEST_START, round(num("initial_layer_speed") * 0.6, 5))) : [];
    case "moreTop":
      return num("top_shell_layers") < MOST_TOP ? set("top_shell_layers", Math.min(MOST_TOP, num("top_shell_layers") + 2)) : [];
    case "moreInfill":
      return num("sparse_infill_density") < MOST_INFILL ? set("sparse_infill_density", Math.min(MOST_INFILL, num("sparse_infill_density") + 10)) : [];
    case "calmWall":
      return num("outer_wall_speed") > SLOWEST_WALL ? set("outer_wall_speed", Math.max(SLOWEST_WALL, round(num("outer_wall_speed") * 0.7, 5))) : [];
    case "softWall": {
      // 0 follows the usual acceleration.
      const now = num("outer_wall_acceleration") || num("default_acceleration");
      return now > SOFTEST_WALL ? set("outer_wall_acceleration", Math.max(SOFTEST_WALL, round(now / 2, 100))) : [];
    }
    case "addSupport":
      return p.supportless || p.values.enable_support === true ? [] : Object.entries(AUTO_SUPPORT).flatMap(([key, on]) => set(key, on));
    case "closerSupport": {
      if (p.supportless || p.values.enable_support !== true) return [];
      const gap = num("support_top_z_distance");
      const angle = num("support_threshold_angle") || 30;
      return [
        ...(gap > CLOSEST_SUPPORT ? set("support_top_z_distance", Math.max(CLOSEST_SUPPORT, round(gap - 0.05, 0.01))) : []),
        ...(angle < STEEPEST ? set("support_threshold_angle", Math.min(STEEPEST, angle + 10)) : []),
      ];
    }
    case "fartherSupport": {
      const gap = num("support_top_z_distance");
      if (p.supportless || p.values.enable_support !== true || gap >= FARTHEST_SUPPORT) return [];
      return set("support_top_z_distance", Math.min(FARTHEST_SUPPORT, round(gap + 0.05, 0.01)));
    }
    case "moreFan":
      return tune("overhang_fan_speed", (now) => now + 30);
    case "moreWalls":
      // A vase has the one wall it goes up with.
      return num("wall_loops") < MOST_WALLS && p.values.spiral_mode !== true ? set("wall_loops", num("wall_loops") + 1) : [];
    case "hotter":
      return tune("nozzle_temperature", (now) => now + 5);
    case "liftNozzle":
      return tune("filament_z_hop", (now) => Math.max(now, LIFT_MM));
    default:
      return [];
  }
}

const TESTS: Partial<Record<StepId, CalibrationKind>> = { temperatureTest: "temperature", retractionTest: "retraction", flowTest: "flow", speedTest: "maxSpeed" };
const BY_HAND: ReadonlySet<StepId> = new Set(["cleanPlate", "dry", "turnPart", "layDown", "freeSpool"]);
const ON_PRINTER: ReadonlySet<StepId> = new Set(["steadyPrinter", "belts", "clearPath", "cleanNozzle"]);

/** What is left to try for this defect; settings with no room to move are out. */
export function stepsFor(defect: Defect, p: Patient): Step[] {
  return PLANS[defect].flatMap((id): Step[] => {
    const test = TESTS[id];
    if (test) return [{ id, kind: "test", test }];
    if (BY_HAND.has(id)) return [{ id, kind: "hand" }];
    if (ON_PRINTER.has(id)) return [{ id, kind: "machine" }];
    const changes = changesOf(id, p);
    return changes.length > 0 ? [{ id, kind: "setting", changes }] : [];
  });
}

/** The same changes as the plate takes them. */
export function treatment(changes: readonly Change[]): { values: Record<string, SettingValue>; tuning: Tuning } {
  const values: Record<string, SettingValue> = {};
  const tuning: Tuning = {};
  for (const c of changes) {
    if (c.filament) tuning[c.filament] = { ...tuning[c.filament], [c.id]: Number(c.to) };
    else values[c.id] = c.to;
  }
  return { values, tuning };
}

const KEY = "brixell.doctor.tried";
/** After this long it is another spool, another part and another story. */
const FORGOTTEN = 30 * 24 * 3_600_000;

type Tried = Partial<Record<StepId, number>>;

function readAll(): Record<string, Tried> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, Tried>) : {};
  } catch {
    return {};
  }
}

const caseOf = (machine: string, defect: Defect) => `${machine}|${defect}`;

/** When each fix was last tried for this defect on this printer. */
export function triedFor(machine: string, defect: Defect, now = Date.now()): Tried {
  const own: unknown = readAll()[caseOf(machine, defect)];
  if (!own || typeof own !== "object") return {};
  return Object.fromEntries(Object.entries(own).filter(([id, at]) => (STEPS as readonly string[]).includes(id) && typeof at === "number" && now - at < FORGOTTEN));
}

function keep(machine: string, defect: Defect, tried: Tried) {
  const all = readAll();
  if (Object.keys(tried).length > 0) all[caseOf(machine, defect)] = tried;
  else delete all[caseOf(machine, defect)];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage blocked: the next visit starts from the first fix again.
  }
}

/** `at` null takes it back. */
export function noteTried(machine: string, defect: Defect, step: StepId, at: number | null) {
  const tried = triedFor(machine, defect);
  if (at === null) delete tried[step];
  else tried[step] = at;
  keep(machine, defect, tried);
}

export const startOver = (machine: string, defect: Defect) => keep(machine, defect, {});

/** The one to do now: the likeliest not tried yet. */
export const nextStep = (steps: readonly Step[], tried: Tried): Step | null => steps.find((s) => tried[s.id] === undefined) ?? null;

/** What the window opens with. */
export interface Visit {
  defect?: Defect;
  /** The print it is about, for its photo. */
  print?: string;
}

/** `id` starts the window afresh when another visit begins with it open. */
let visit: (Visit & { id: number }) | null = null;
let visits = 0;
const listeners = new Set<() => void>();
function set(next: typeof visit) {
  visit = next;
  for (const l of listeners) l();
}
export const openDoctor = (wanted: Visit = {}) => set({ ...wanted, id: ++visits });
export const closeDoctor = () => set(null);
export function useVisit(): typeof visit {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => visit,
  );
}
