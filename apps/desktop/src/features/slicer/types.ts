/** Types mirrored from the Rust side (apps/desktop/src-tauri/src/workspace.rs and crates/core). */

export type SettingValue = boolean | number | string;

export type SettingKind =
  | { type: "number"; min: number; max: number; step: number; unit: string; percent: boolean }
  | { type: "integer"; min: number; max: number }
  | { type: "toggle" }
  | { type: "choice"; options: string[] };

export type SettingGroup = "quality" | "strength" | "speed" | "support" | "adhesion" | "multiColor" | "special";

export interface SettingDef {
  id: string;
  group: SettingGroup;
  level: "simple" | "advanced";
  kind: SettingKind;
  /** Sub-heading inside the group's tab; the interface places settings with orcaLayout.ts. */
  section: string;
}

export interface MachineInfo {
  name: string;
  model: string;
  bedPolygon: [number, number][];
  bedSize: [number, number];
  maxHeight: number;
  nozzleDiameter: number;
  /** Limits of a variable layer height (missing in old fixtures). */
  minLayerHeight?: number;
  maxLayerHeight?: number;
  multiMaterial: boolean;
  user: boolean;
}

export interface FilamentInfo {
  name: string;
  material: string;
  vendor: string;
  density: number;
  diameterMm: number;
  costPerKg: number;
  nozzleTemp: number;
  bedTemp: number;
  user: boolean;
}

export interface ProcessInfo {
  name: string;
  layerHeight: number;
  values: Record<string, SettingValue>;
  user: boolean;
}

export type ProfileKind = "machine" | "filament" | "process";

export type ProfileFieldKind =
  | { type: "number"; min: number; max: number; step: number; unit: string }
  | { type: "integer"; min: number; max: number }
  | { type: "text"; multiline: boolean }
  | { type: "choice"; options: string[] };

export interface ProfileField {
  id: string;
  profile: ProfileKind;
  group: string;
  kind: ProfileFieldKind;
}

export interface ProfileDetail {
  name: string;
  kind: ProfileKind;
  user: boolean;
  base: string | null;
  values: Record<string, number | string>;
  fields: ProfileField[];
}

export interface PrinterSetup {
  machine: MachineInfo;
  processes: ProcessInfo[];
  defaultProcess: string;
  filaments: FilamentInfo[];
  defaultFilament: string;
  settings: SettingDef[];
  strengths: StrengthPreset[];
}

export type StrengthId = "light" | "standard" | "strong" | "maximum";

export interface StrengthPreset {
  id: StrengthId;
  values: Record<string, SettingValue>;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MeshReport {
  triangleCount: number;
  vertexCount: number;
  bounds: { min: Vec3; max: Vec3 };
  volumeMm3: number;
  surfaceAreaMm2: number;
  openEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  isWatertight: boolean;
  isInverted: boolean;
}

export interface ModelInfo {
  id: number;
  name: string;
  source: string;
  report: MeshReport;
}

export interface AppError {
  code: string;
  detail: string;
}

export interface OpenResult {
  models: ModelInfo[];
  errors: { path: string; error: AppError }[];
}

export interface SlicerInstall {
  id: string;
  name: string;
  version: string | null;
  path: string;
}

export interface CostInputs {
  pricePerKg: number[];
  printerWatts: number;
  energyPriceKwh: number;
  printerPrice: number;
  printerLifetimeHours: number;
  failureRate: number;
}

export interface GcodeSummary {
  printSeconds: number;
  gramsPerFilament: number[];
  mmPerFilament: number[];
  layerCount: number;
  filamentChanges: number;
  purgeGrams?: number;
  maxZ: number;
}

export interface CostBreakdown {
  filament: number;
  energy: number;
  machineWear: number;
  failures: number;
  total: number;
}

export interface SliceResult {
  engine: { id: string; name: string; version: string | null };
  summary: GcodeSummary;
  cost: CostBreakdown;
  gcodePath: string;
}

export interface PlacedRequest {
  id: number;
  matrix: number[];
  filament: number;
  extras?: {
    settings: Record<string, SettingValue>;
    ranges: { fromZ: number; toZ: number; settings: Record<string, SettingValue> }[];
    volumes: { id: number; kind: string; matrix: number[]; settings: Record<string, SettingValue> }[];
    layerHeights: [number, number][];
    paint?: { supportEnforce: number[]; supportBlock: number[]; seamEnforce: number[]; seamBlock: number[]; colors: [number, number][] };
  };
}

export interface SliceRequest {
  machine: string;
  process: string;
  overrides: Record<string, SettingValue>;
  filaments: string[];
  objects: PlacedRequest[];
  cost: CostInputs;
  /** Filament changes by layer: (height mm, ACE slot from 1). */
  colorChanges?: [number, number][];
  /** A calibration print on the plate: what changes along its height. */
  calibration?: import("./calibration").CalibrationExtras;
  /** Purge between filaments: row = from, column = to, one row per filament sent. */
  flush?: { volumes: number[]; multiplier: number };
}

/** Feature ids from crates/core/src/gcode.rs (`Feature`). */
export const FEATURES = [
  "outerWall",
  "innerWall",
  "overhangWall",
  "sparseInfill",
  "solidInfill",
  "topSurface",
  "bottomSurface",
  "bridge",
  "gapFill",
  "skirtBrim",
  "support",
  "supportInterface",
  "primeTower",
  "ironing",
  "travel",
  "other",
] as const;
export type Feature = (typeof FEATURES)[number];

export interface LayerPaths {
  z: number;
  /** x1, y1, x2, y2 per segment. */
  segments: Float32Array;
  features: Uint8Array;
  tools: Uint8Array;
  /** G-code line (from 1) of each segment. */
  lines: Uint32Array;
  /** Seconds of each segment at its feed rate (short of the real time: no acceleration). */
  seconds: Float32Array;
  /** Seconds of the layer spent travelling, retracting and changing Z. */
  travelSeconds: number;
  /** Per segment, for the preview colors: mm/s, mm, mm, %, °C, mm³/s. */
  speeds: Float32Array;
  widths: Float32Array;
  heights: Float32Array;
  fans: Float32Array;
  temps: Float32Array;
  flows: Float32Array;
}

export interface ModelOrigin {
  provider: "thingiverse";
  thingId: number;
  fileId?: number;
  title: string;
  variantId?: string;
}

export interface RepairReport {
  removedDegenerate: number;
  weldedVertices: number;
  flippedNormals: boolean;
  removedDuplicateFaces: number;
  filledHoles: number;
  watertightAfter: boolean;
}

/** Brixell settings saved inside a project 3MF (Metadata/brixell_project.json, under "app"). */
export interface ProjectFile {
  printer: string;
  process: string;
  overrides: Record<string, SettingValue>;
  slots: { filament: string; color: string }[];
  flush?: import("./flush").FlushSettings;
  /** Same order as the parts in the file. */
  objects: {
    filament: number;
    placement: import("./geometry").Placement;
    /** From 0; missing means the first plate. */
    plate?: number;
    /** False for a part kept on the plate but out of the slice. */
    printable?: false;
    origin?: ModelOrigin;
    settings?: Record<string, SettingValue>;
    ranges?: { from: number; to: number; settings: Record<string, SettingValue> }[];
    layerHeights?: [number, number][];
    paint?: { supportEnforce: number[]; supportBlock: number[]; seamEnforce: number[]; seamBlock: number[]; colors: [number, number][] };
    calibration?: import("./calibration").CalibrationExtras;
    /** Attached volumes; `item` is their place among the file's meshes, after every part. */
    volumes?: {
      item: number;
      kind: string;
      offset: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
      settings: Record<string, SettingValue>;
    }[];
  }[];
}

/** Pins that line the halves of a cut up (Orca's cut connectors). */
export interface CutConnectors {
  /** plug: pin on the bottom, hole on top; dowel: holes in both and loose pins. */
  kind: "plug" | "dowel";
  count: number;
  diameter: number;
  depth: number;
  tolerance: number;
}

export interface CutOptions {
  /** Height of the plane through the part's middle, mm above the bed. */
  z: number;
  /** Tilt of the plane around X, then Y, in degrees. */
  tiltX: number;
  tiltY: number;
  upperOnCut: boolean;
  lowerOnCut: boolean;
  connectors: CutConnectors | null;
}

export type BoolOp = "union" | "subtract" | "intersect";

/** 3D text in one of the computer's fonts. */
export interface TextOptions {
  text: string;
  font: string;
  /** About the height of a capital letter, mm. */
  size: number;
  depth: number;
  bold: boolean;
  italic: boolean;
}

export const PRIMITIVES = ["cube", "cylinder", "sphere", "cone", "torus"] as const;
export type PrimitiveKind = (typeof PRIMITIVES)[number];
