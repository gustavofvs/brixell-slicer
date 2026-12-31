import type { HeightRange } from "./state";
import type { FilamentInfo, MachineInfo, SettingValue } from "./types";
import { t } from "@/i18n";

/** Orca's Calibration menu, the tests we offer. */
export type CalibrationKind = "temperature" | "flow" | "pressureAdvance" | "retraction" | "maxSpeed";

export const CALIBRATIONS: CalibrationKind[] = ["temperature", "flow", "pressureAdvance", "retraction", "maxSpeed"];

/** Shapes the Rust side builds (crates/mesh/src/calibration.rs). */
export type CalibrationShape = "temperatureTower" | "flowTile" | "pressureTower" | "retractionTower" | "speedTower";

/** From `z` mm up, print with these values (crates/core/src/calibration.rs). */
export interface CalibrationBand {
  z: number;
  temperature?: number;
  pressureAdvance?: number;
  retraction?: number;
}

/** What a calibration part carries to the slicer. */
export interface CalibrationExtras {
  bands: CalibrationBand[];
  maxVolumetricSpeed?: number;
  /** Shortest layer, s: less than the filament asks for, where slowing down to cool would hide the test. */
  layerTime?: number;
  /** The test it belongs to (calibrationRuns.ts), to ask about it once it is printed. */
  run?: string;
}

export interface CalibrationItem {
  shape: CalibrationShape;
  name: string;
  labels: string[];
  height: number;
  settings?: Record<string, SettingValue>;
  ranges?: HeightRange[];
  layerHeights?: [number, number][];
  calibration?: CalibrationExtras;
}

/** Start, end and step of the value the test sweeps. */
export interface Sweep {
  start: number;
  end: number;
  step: number;
}

export const DEFAULT_SWEEPS: Record<CalibrationKind, Sweep> = {
  temperature: { start: 230, end: 190, step: 5 },
  flow: { start: -20, end: 20, step: 5 },
  pressureAdvance: { start: 0, end: 0.1, step: 0.002 },
  retraction: { start: 0, end: 2, step: 0.1 },
  maxSpeed: { start: 5, end: 20, step: 0.5 },
};

/** Block height of the temperature tower, as in the Rust shape. */
const BLOCK = 10;
/** Height of a level with its number on the front of the tower. */
const NUMBERED = 5;
/** Height per step of the towers with more levels than there is room for numbers. */
const PER_STEP = 1;
/** Base under the retraction pillars. */
const BASE = 1;
/** More levels than this print as one plain tower, read by its height. */
export const MOST_NUMBERS = 12;

/** One value of a test, and where it is on the print. */
export interface CalibrationLevel {
  /** What is written on the part next to it; empty when it is found by height. */
  label: string;
  value: number;
  /** Where it starts, mm from the bed (0 for the tiles, which lie side by side). */
  from: number;
}

const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;

function levelHeight(kind: CalibrationKind, count: number): number {
  return kind === "temperature" ? BLOCK : count <= MOST_NUMBERS ? NUMBERED : PER_STEP;
}

export function calibrationLevels(kind: CalibrationKind, sweep: Sweep): CalibrationLevel[] {
  const values = sweepValues(sweep);
  const tall = levelHeight(kind, values.length);
  return values.map((value, i) => ({
    value,
    label: kind === "temperature" ? String(Math.round(value)) : kind === "flow" ? signed(value) : values.length <= MOST_NUMBERS ? String(i + 1) : "",
    // The base of the pillars prints with the first length too.
    from: kind === "flow" ? 0 : i * tall + (kind === "retraction" && i > 0 ? BASE : 0),
  }));
}

export function calibrationHeight(kind: CalibrationKind, count: number): number {
  return kind === "flow" ? 3 : count * levelHeight(kind, count) + (kind === "retraction" ? BASE : 0);
}

/** The level printed at height `z` mm. */
export function levelAt(levels: readonly CalibrationLevel[], z: number): number {
  return Math.max(0, levels.filter((l) => l.from <= z + 1e-9).length - 1);
}

/** The line of the speed tower, set on it so its speeds melt what the test says: 0.2 x 0.45 mm on a 0.4 mm nozzle. */
function speedLine(nozzle: number) {
  const layer = Math.round(nozzle * 50) / 100;
  const width = Math.round(nozzle * 112.5) / 100;
  // A line has round sides, so it holds less than its rectangle.
  return { layer, width, area: layer * (width - layer * (1 - Math.PI / 4)) };
}

/** Values from start to end (either way), at most 150. */
export function sweepValues({ start, end, step }: Sweep): number[] {
  const s = Math.abs(step) || 1;
  const dir = end >= start ? 1 : -1;
  const n = Math.min(150, Math.floor(Math.abs(end - start) / s + 1e-9) + 1);
  return Array.from({ length: n }, (_, i) => Math.round((start + dir * i * s) * 1e6) / 1e6);
}

const walls = { wall_loops: 1, sparse_infill_density: 0, top_shell_layers: 0 } satisfies Record<string, SettingValue>;

/** Supports would hide what the test shows. */
const bare = { enable_support: false } satisfies Record<string, SettingValue>;

/** Project settings that would turn a test into another print. */
const SPOILERS = ["spiral_mode", "enable_support", "print_sequence", "fuzzy_skin", "brixell_supportless", "brixell_supportless_pillars"];

/** The project's changes to the preset, without those. The preset may hold what hangs by itself. */
export function calibrationOverrides(overrides: Record<string, SettingValue>): Record<string, SettingValue> {
  return { ...Object.fromEntries(Object.entries(overrides).filter(([id]) => !SPOILERS.includes(id))), ...bare };
}

/** The parts of a test and what changes along each one. */
export function calibrationItems(kind: CalibrationKind, sweep: Sweep, nozzle = 0.4): CalibrationItem[] {
  const levels = calibrationLevels(kind, sweep);
  const height = calibrationHeight(kind, levels.length);
  const numbers = levels.map((l) => l.label).filter(Boolean);
  switch (kind) {
    case "temperature":
      return [
        {
          shape: "temperatureTower",
          name: t.calibration.parts.temperature,
          labels: numbers,
          height,
          settings: bare,
          calibration: { bands: levels.map((l) => ({ z: l.from, temperature: l.value })) },
        },
      ];
    case "flow":
      return levels.map((l) => ({
        shape: "flowTile",
        name: t.calibration.parts.flow(`${l.label}%`),
        labels: [l.label],
        height,
        settings: { ...bare, print_flow_ratio: Math.round((1 + l.value / 100) * 1000) / 1000 },
        calibration: { bands: [] },
      }));
    case "pressureAdvance":
      return [
        {
          shape: "pressureTower",
          name: t.calibration.parts.pressureAdvance,
          labels: numbers,
          height,
          settings: { ...bare, ...walls },
          calibration: { bands: levels.map((l) => ({ z: l.from, pressureAdvance: l.value })), layerTime: 1 },
        },
      ];
    case "retraction":
      return [
        {
          shape: "retractionTower",
          name: t.calibration.parts.retraction,
          labels: numbers,
          height,
          settings: bare,
          calibration: { bands: levels.map((l) => ({ z: l.from, retraction: l.value })) },
        },
      ];
    case "maxSpeed": {
      const line = speedLine(nozzle);
      return [
        {
          shape: "speedTower",
          name: t.calibration.parts.maxSpeed,
          labels: numbers,
          height,
          settings: { ...bare, ...walls, bottom_shell_layers: 1, outer_wall_line_width: line.width },
          layerHeights: [
            [0, line.layer],
            [height, line.layer],
          ],
          ranges: levels.map((l, i) => ({ from: l.from, to: levels[i + 1]?.from ?? height, settings: { outer_wall_speed: Math.round(l.value / line.area) } })),
          calibration: { bands: [], maxVolumetricSpeed: Math.max(...levels.map((l) => l.value)) + 1, layerTime: 0 },
        },
      ];
    }
  }
}

/** Where each test's answer is kept in the filament profile. */
export const CALIBRATED_FIELD: Record<CalibrationKind, string> = {
  temperature: "nozzle_temperature",
  flow: "filament_flow_ratio",
  pressureAdvance: "pressure_advance",
  retraction: "filament_retraction_length",
  maxSpeed: "filament_max_volumetric_speed",
};

/** What the filament prints with today on this printer. */
export function currentValue(kind: CalibrationKind, filament: FilamentInfo): number | undefined {
  return filament.tunables?.[CALIBRATED_FIELD[kind]]?.value ?? (kind === "temperature" && filament.nozzleTemp > 0 ? filament.nozzleTemp : undefined);
}

const roundTo = (v: number, step: number) => Math.round(Math.round(v / step) * step * 1e6) / 1e6;
/** Hotter than this a hot end without a metal throat gives off fumes (crates/core/src/tuning.rs). */
const NOZZLE_CEILING = 300;

/** The range worth printing for this filament: around what it uses now, inside what it takes. */
export function sweepFor(kind: CalibrationKind, filament: FilamentInfo | undefined, machine?: Pick<MachineInfo, "nozzleDiameter" | "maxSpeed">): Sweep {
  const now = filament && currentValue(kind, filament);
  if (now === undefined || now <= 0) {
    if (kind !== "pressureAdvance" && kind !== "flow") return DEFAULT_SWEEPS[kind];
  }
  const v = now ?? 0;
  switch (kind) {
    case "temperature": {
      const [low, high] = filament?.nozzleRange ?? [v - 15, v + 5];
      // Strings, the usual complaint, are solved on the colder side.
      const start = Math.floor(Math.min(v + 10, high, Math.max(NOZZLE_CEILING, v)) / 5) * 5;
      const end = Math.ceil(Math.max(v - 25, low) / 5) * 5;
      // A profile at the edge of its range still gets levels to compare.
      return { start: Math.max(start, end + 10), end, step: 5 };
    }
    case "flow":
      return { start: -9, end: 9, step: 3 };
    case "pressureAdvance": {
      const step = Math.max(0.005, roundTo((v || 0.04) / 4, 0.001));
      return { start: 0, end: roundTo(step * 8, 0.001), step };
    }
    case "retraction": {
      const step = Math.max(0.1, roundTo(v / 4, 0.05));
      return { start: step, end: roundTo(Math.min(step * 8, 10), 0.05), step };
    }
    case "maxSpeed": {
      const step = Math.max(0.5, roundTo(v / 10, 0.5));
      const start = Math.max(0.5, roundTo(v - 3 * step, 0.5));
      const most = machine?.maxSpeed ? machine.maxSpeed * speedLine(machine.nozzleDiameter || 0.4).area : Infinity;
      const end = Math.min(roundTo(v + 5 * step, 0.5), 60, most);
      return { start, end: Math.max(end, start + step), step };
    }
  }
}

/** What goes into the profile for a level: flow counts from what the filament had, and the speed keeps a margin. */
export function calibratedValue(kind: CalibrationKind, level: number, before: number | undefined): number {
  switch (kind) {
    case "temperature":
      return Math.round(level);
    case "flow":
      return Math.min(1.5, Math.max(0.5, Math.round((before ?? 1) * (1 + level / 100) * 1000) / 1000));
    case "maxSpeed":
      // One wall of a round tower is the easiest print there is: real parts need some room.
      return Math.max(0.5, Math.floor(level * 0.9 * 2 + 1e-9) / 2);
    default:
      return level;
  }
}

/** All the bands of the parts on a plate, and the highest flow limit any asks for. */
export function plateCalibration(objects: { calibration?: CalibrationExtras }[]): CalibrationExtras | undefined {
  const withCal = objects.map((o) => o.calibration).filter((c): c is CalibrationExtras => c !== undefined);
  if (withCal.length === 0) return undefined;
  const mvs = withCal.map((c) => c.maxVolumetricSpeed).filter((v): v is number => v !== undefined);
  const times = withCal.map((c) => c.layerTime).filter((v): v is number => v !== undefined);
  return {
    bands: withCal.flatMap((c) => c.bands),
    ...(mvs.length > 0 ? { maxVolumetricSpeed: Math.max(...mvs) } : {}),
    ...(times.length > 0 ? { layerTime: Math.min(...times) } : {}),
  };
}
