import type { HeightRange } from "./state";
import type { SettingValue } from "./types";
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
/** Height per step of the towers that change every millimetre. */
const PER_STEP = 1;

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

/** The parts of a test and what changes along each one. */
export function calibrationItems(kind: CalibrationKind, sweep: Sweep, nozzle = 0.4): CalibrationItem[] {
  const values = sweepValues(sweep);
  switch (kind) {
    case "temperature":
      return [
        {
          shape: "temperatureTower",
          name: t.calibration.parts.temperature,
          labels: values.map((v) => String(Math.round(v))),
          height: values.length * BLOCK,
          calibration: { bands: values.map((v, i) => ({ z: i * BLOCK, temperature: v })) },
        },
      ];
    case "flow":
      return values.map((m) => ({
        shape: "flowTile",
        name: t.calibration.parts.flow(`${m > 0 ? "+" : ""}${m}%`),
        labels: [`${m > 0 ? "+" : ""}${m}`],
        height: 3,
        settings: { print_flow_ratio: Math.round((1 + m / 100) * 1000) / 1000 },
      }));
    case "pressureAdvance":
      return [
        {
          shape: "pressureTower",
          name: t.calibration.parts.pressureAdvance,
          labels: [],
          height: values.length * PER_STEP,
          settings: walls,
          calibration: { bands: values.map((v, i) => ({ z: i * PER_STEP, pressureAdvance: v })), layerTime: 1 },
        },
      ];
    case "retraction":
      return [
        {
          shape: "retractionTower",
          name: t.calibration.parts.retraction,
          labels: [],
          height: 1 + values.length * PER_STEP,
          // The base (1 mm) prints with the first length too.
          calibration: { bands: values.map((v, i) => ({ z: i === 0 ? 0 : 1 + i * PER_STEP, retraction: v })) },
        },
      ];
    case "maxSpeed": {
      const line = speedLine(nozzle);
      const height = values.length * PER_STEP;
      return [
        {
          shape: "speedTower",
          name: t.calibration.parts.maxSpeed,
          labels: [],
          height,
          settings: { ...walls, bottom_shell_layers: 1, outer_wall_line_width: line.width },
          layerHeights: [
            [0, line.layer],
            [height, line.layer],
          ],
          ranges: values.map((v, i) => ({ from: i * PER_STEP, to: (i + 1) * PER_STEP, settings: { outer_wall_speed: Math.round(v / line.area) } })),
          calibration: { bands: [], maxVolumetricSpeed: Math.max(...values) + 1, layerTime: 0 },
        },
      ];
    }
  }
}

/** The value printed at height `z` mm of a test (to read the result off the print). */
export function valueAt(kind: CalibrationKind, sweep: Sweep, z: number): number | undefined {
  const values = sweepValues(sweep);
  const i = kind === "temperature" ? Math.floor(z / BLOCK) : kind === "retraction" ? Math.floor(Math.max(0, z - 1) / PER_STEP) : Math.floor(z / PER_STEP);
  return values[Math.min(values.length - 1, Math.max(0, i))];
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
