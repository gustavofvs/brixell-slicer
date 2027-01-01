/** Types mirrored from the Rust side (apps/desktop/src-tauri/src/workspace.rs and crates/core). */

import type { MeshData } from "./api";
import type { PaintChannel, PaintTree } from "./paint";
import type { VolumeKind } from "./state";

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
  /** Sub-heading inside the group's tab; the interface places settings with settingsLayout.ts. */
  section: string;
}

export interface MachineInfo {
  name: string;
  /** Maker, as people call it ("Anycubic", "Bambu Lab"). */
  vendor?: string;
  model: string;
  bedPolygon: [number, number][];
  bedSize: [number, number];
  /** Boxes of the bed where nothing can print: x0, y0, x1, y1. */
  blocked?: [number, number, number, number][];
  maxHeight: number;
  nozzleDiameter: number;
  /** Limits of a variable layer height (missing in old fixtures). */
  minLayerHeight?: number;
  maxLayerHeight?: number;
  /** Space around a part and height under the gantry when printing one part at a time (missing in old fixtures). */
  headRadius?: number;
  headHeight?: number;
  /** Fastest it may go (mm/s) and speed up (mm/s²); 0 when unknown (missing in old fixtures). */
  maxSpeed?: number;
  maxAcceleration?: number;
  multiMaterial: boolean;
  /** Its filament changer ("AMS", "ACE Pro"). */
  changer?: string | null;
  /** Takes a `.gcode.3mf` package (Bambu Lab) instead of plain G-code. */
  gcode3mf?: boolean;
  /** Can print from the Anycubic cloud. */
  cloud?: boolean;
  /** Nozzles on its head. */
  nozzles?: number;
  /** The one that prints when nobody chooses, 0 the left one. */
  mainNozzle?: number;
  /** What each nozzle reaches, the left one first; empty with only one. */
  eachNozzle?: NozzleInfo[];
  /** Name of its build plate in assets/beds. */
  plate?: string | null;
  /** Closed on all sides; null when nothing says (missing in old fixtures). */
  enclosed?: boolean | null;
  /** Rockwell hardness of the nozzle; null when unknown (missing in old fixtures). */
  nozzleHardness?: number | null;
  user: boolean;
}

/** One nozzle of a printer with two. */
export interface NozzleInfo {
  /** Like the printer's `blocked`, when this nozzle prints. */
  blocked: [number, number, number, number][];
  maxHeight: number;
  /** Materials its maker keeps out of it. */
  refuses: string[];
}

export interface FilamentInfo {
  name: string;
  material: string;
  vendor: string;
  density: number;
  diameterMm: number;
  costPerKg: number;
  nozzleTemp: number;
  /** Coldest and hottest the maker says it prints at (missing in old fixtures). */
  nozzleRange?: [number, number] | null;
  bedTemp: number;
  /** Rockwell hardness the nozzle needs; 0 when any will do (missing in old fixtures). */
  needsHardness?: number;
  /** Made for supports (missing in old fixtures). */
  forSupports?: boolean;
  /** What a print may change in it on this printer, and how far (missing in old fixtures). */
  tunables?: Record<string, { value: number; min: number; max: number }>;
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
  /** Holes, flaps and faces turned the wrong way: what breaks the outline of a layer. */
  unpairedEdges: number;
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

/** What a file told about a part besides its mesh. Slots are the file's own, from 1. */
export interface OpenedDetails {
  /** The part's model. */
  id: number;
  filament: number;
  /** (triangle, what is painted in it). */
  paint: Record<PaintChannel, [number, PaintTree][]>;
  settings: Record<string, SettingValue>;
  /** Attached to the part, where the file had them; filament 0 prints with the part's. */
  volumes: { model: ModelInfo; kind: VolumeKind; filament: number; settings: Record<string, SettingValue> }[];
}

export interface OpenResult {
  models: ModelInfo[];
  details: OpenedDetails[];
  /** By file: the filaments of the project it was saved from, slot 1 first. */
  filaments: Record<string, { color: string; material: string }[]>;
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
  /** Printing without supports: heights (mm) where a part starts in mid air. */
  floatingStarts?: number[];
  /** Printing without supports: heights (mm) where a part starts in mid air and a thin pillar holds it. */
  pillars?: number[];
  /** Printing without supports: how far (mm) waves of plastic get from what holds them. */
  waveReach?: number;
  /** The Brix that takes the prime tower's place, when asked, or why there is none. */
  primeFigure?: "printed" | "no room" | "too tall";
  maxZ: number;
  /** Filament swaps the person makes by hand, in print order (missing in old fixtures). */
  swaps?: FilamentSwap[];
  /** Every filament change in print order, by hand or by the ACE or AMS. */
  changes?: FilamentSwap[];
  /** Layers as the file counts them: parts printed in turns pass the same height more than once. */
  fileLayers?: number;
  /** What "change colour less" did: "used", or why not (see colorChanges.ts). */
  colorBlocks?: string;
}

/** What printing without supports has to say about a slice. */
export type InAir = Pick<GcodeSummary, "floatingStarts" | "pillars" | "waveReach">;

/** One change of filament during the print. */
export interface FilamentSwap {
  /** Layer where it happens, from 0. */
  layer: number;
  z: number;
  /** Filament slots, from 1. */
  from: number;
  to: number;
  /** Print time until that layer, without the stops. */
  seconds: number;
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
    volumes: { id: number; kind: string; matrix: number[]; settings: Record<string, SettingValue>; filament: number }[];
    layerHeights: [number, number][];
    paint?: { supportEnforce: number[]; supportBlock: number[]; seamEnforce: number[]; seamBlock: number[]; fuzzy?: number[]; colors: [number, number][]; pieces: number[][] };
    /** x, y and radius on the bed, mm. */
    brimEars?: [number, number, number][];
  };
}

export interface SliceRequest {
  machine: string;
  process: string;
  overrides: Record<string, SettingValue>;
  filaments: string[];
  /** What this print changes in each filament sent. */
  tuning?: Record<string, number>[];
  /** Color of each filament sent, `#RRGGBB`. */
  colors?: string[];
  objects: PlacedRequest[];
  cost: CostInputs;
  /** Filament changes by layer: (height mm, ACE slot from 1). */
  colorChanges?: [number, number][];
  /** The printer stops at every filament change and the person swaps the spool. */
  manualChanges?: boolean;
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

/** The moves of one layer: views over the buffers of the whole print. */
export interface LayerPaths {
  z: number;
  /** Moves in the layers below. */
  start: number;
  /** 8 numbers per move: see `PreviewPaths.beads`. */
  beads: Uint16Array;
  features: Uint8Array;
  /** G-code line (from 1) of each move. */
  lines: Uint32Array;
  /** Seconds of each move at its feed rate (short of the real time: no acceleration). */
  seconds: Float32Array;
  /** Seconds of the layer spent travelling, retracting and changing Z. */
  travelSeconds: number;
  /** Per move, for the preview colors, in 0.1 mm/s, 0.01 %, 0.1 °C and 0.01 mm³/s: `RAMP_STEP` has the units. */
  speeds: Uint16Array;
  fans: Uint16Array;
  temps: Uint16Array;
  flows: Uint16Array;
}

/** Every printed line of a slice, in the shape the graphics card draws. */
export interface PreviewPaths {
  layers: LayerPaths[];
  total: number;
  /** x1, y1, x2, y2, z of the middle (all `origin + value * step`), width and height in µm, line type + 256 × slot. */
  beads: Uint16Array;
  features: Uint8Array;
  origin: [number, number, number];
  step: [number, number, number];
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
  /** `name` is what the author calls the color, for the question of `askColors`. */
  slots: { filament: string; color: string; name?: string }[];
  /** Made for another person's printer: ask which slot has each color when it opens. */
  askColors?: boolean;
  /** Filament values changed for this project, by profile. */
  tuning?: import("./guide/decide").Tuning;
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
    paint?: import("./paint").ObjectPaint;
    brimEars?: import("./ears/ears").BrimEar[];
    calibration?: import("./calibration").CalibrationExtras;
    /** Attached volumes; `item` is their place among the file's meshes, after every part. */
    volumes?: {
      item: number;
      kind: string;
      offset: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
      settings: Record<string, SettingValue>;
      filament?: number;
      /** Its place is in the part's own millimetres (turning with it); missing in files from before 0.3.2. */
      onPart?: true;
    }[];
  }[];
  /** What each plate has of its own; missing in older files. */
  plates?: PlateMarks[];
  /** What the whole project takes, when every plate was sliced as it was saved. For who reads the file without slicing it. */
  sliced?: SlicedNumbers;
}

export interface SlicedNumbers {
  seconds: number;
  filaments: { material: string; color: string; grams: number }[];
}

/** What a plate has of its own: pauses and filament changes by height, set on its preview, and its print settings. */
export interface PlateMarks {
  /** Missing when the plate is known by its number. */
  name?: string;
  pauses?: number[];
  colors?: import("./state").ColorChange[];
  /** Missing when it prints with the project's settings. */
  setup?: import("./state").PrintSetup;
}

/** A piece of a cut part. */
export interface CutPiece {
  role: "lower" | "upper" | "dowel";
  model: ModelInfo;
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
  /** Thickness (mm) of a name tag under the letters, with a key ring hole. */
  tag?: number;
}

export type MakerKind = "secret" | "keychain" | "deskSign" | "doorSign" | "cakeTopper" | "medal" | "trophy";

/** A piece made from a name (see crates/mesh/src/maker.rs). */
export interface MakerOptions {
  kind: MakerKind;
  text: string;
  /** A smaller line under the name. */
  second: string;
  font: string;
  /** Longest side, mm. */
  size: number;
  /** Screw holes in a door sign. */
  holes: boolean;
}

type Row = [number, number, number, number];

/** What a piece looks like before it goes on the plate. */
export interface PiecePreview {
  parts: {
    letters: boolean;
    /** Which turning ring it is on, from the middle out; 0 when it doesn't turn. */
    ring: number;
    foot: boolean;
    /** Where each copy goes once put together, as three rows of a matrix. */
    poses: [Row, Row, Row][];
    mesh: MeshData;
  }[];
  /** As it prints, without its feet, mm. */
  size: [number, number, number];
  /** Some stroke is too thin to print well at this size. */
  thin: boolean;
  /** Characters left out, which no font here can draw. */
  missing: string[];
}

/** Pieces ready for the plate; `feet` are the models that are feet. */
export interface MadePieces extends Pick<OpenResult, "models" | "details"> {
  feet: number[];
}

export const PRIMITIVES = ["cube", "cylinder", "sphere", "cone", "torus", "brix", "brixColors"] as const;
export type PrimitiveKind = (typeof PRIMITIVES)[number];

/** What of a part would fall without support. */
export interface SupportNeed {
  /** Surface, mm²: 0 when it prints well with none. */
  area: number;
  /** Separate places. */
  places: number;
  /** Places with nothing at all under them. */
  floating: number;
  /** Places worth a warning; the others only come out rough underneath. */
  serious: number;
}

/** What the person's AI program said about the photo of a bad print. */
export interface PhotoReading {
  defect: string | null;
  also: string[];
  unsure: boolean;
  saw: string;
}
