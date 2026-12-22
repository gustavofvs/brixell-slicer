import { invoke } from "@tauri-apps/api/core";
import type { CalibrationShape } from "./calibration";
import type {
  AppError,
  BoolOp,
  CutOptions,
  TextOptions,
  LayerPaths,
  MachineInfo,
  ModelInfo,
  PrimitiveKind,
  OpenResult,
  PrinterSetup,
  ProfileDetail,
  ProfileKind,
  ProjectFile,
  RepairReport,
  SlicerInstall,
  SliceRequest,
  SliceResult,
} from "./types";

export const api = {
  printerSetup: (machine?: string) => invoke<PrinterSetup>("get_printer_setup", { machine }),
  openModels: (paths: string[]) => invoke<OpenResult>("open_models", { paths }),
  mesh: async (id: number) => decodeMesh(await invoke<ArrayBuffer>("get_mesh", { id })),
  meshLod: async (id: number): Promise<MeshData | null> => {
    const buf = await invoke<ArrayBuffer>("get_mesh_lod", { id });
    return buf.byteLength === 0 ? null : decodeMesh(buf);
  },
  removeModel: (id: number) => invoke<void>("remove_model", { id }),
  addPrimitive: (kind: PrimitiveKind, size: number) => invoke<ModelInfo>("add_primitive", { kind, size }),
  duplicateModel: (id: number) => invoke<ModelInfo>("duplicate_model", { id }),
  repairModel: (id: number) => invoke<{ model: ModelInfo; report: RepairReport }>("repair_model", { id }),
  /** Keeps `share` (0.01–1) of the part's triangles. */
  adaptiveLayers: (id: number, matrix: number[], machine: string, quality: number) =>
    invoke<[number, number][]>("adaptive_layers", { id, matrix, machine, quality }),
  simplifyModel: (id: number, share: number) => invoke<ModelInfo>("simplify_model", { id, share }),
  /** Reads the part's file again. */
  reloadModel: (id: number) => invoke<ModelInfo>("reload_model", { id }),
  /** Swaps the part's shape for another file. */
  replaceModel: (id: number, path: string) => invoke<ModelInfo>("replace_model", { id, path }),
  listPrinters: () => invoke<MachineInfo[]>("list_printers"),
  profile: (kind: ProfileKind, name: string) => invoke<ProfileDetail>("get_profile", { kind, name }),
  /** Saves `base` plus `changes` as the user's profile `name` (same name as one of theirs updates it). */
  saveUserProfile: (kind: ProfileKind, base: string, name: string, changes: Record<string, unknown>) =>
    invoke<ProfileDetail>("save_user_profile", { kind, base, name, changes }),
  importProfiles: (path: string, machine: string) =>
    invoke<{ kind: ProfileKind; name: string; base: string; settings: number }[]>("import_profiles", { path, machine }),
  /** Settings where two profiles of the same kind differ (null: not set in that one). */
  compareProfiles: (kind: ProfileKind, a: string, b: string) =>
    invoke<{ key: string; a: string | null; b: string | null }[]>("compare_profiles", { kind, a, b }),
  deleteUserProfile: (kind: ProfileKind, name: string) => invoke<void>("delete_user_profile", { kind, name }),
  /** Copies a slice's G-code (by its result's path; the last slice when left out) to `dest`. */
  /** Cuts a placed part at height z (mm above the bed); the new parts are in plate coordinates. */
  /** Bottom half, top half, then any loose pins, in plate coordinates. */
  cutModel: (id: number, matrix: number[], options: CutOptions) => invoke<ModelInfo[]>("cut_model", { id, matrix, options }),
  /** The base part, then each other one joined to it in turn, all where they sit; the result is in plate coordinates. */
  booleanModels: (base: number, matrix: number[], others: { id: number; matrix: number[]; op: BoolOp }[]) =>
    invoke<ModelInfo>("boolean_models", { base, matrix, others }),
  addCalibration: (shape: CalibrationShape, labels: string[], height: number, name: string) =>
    invoke<ModelInfo>("add_calibration", { shape, labels, height, name }),
  addText: (options: TextOptions) => invoke<ModelInfo>("add_text", { options }),
  fontFamilies: () => invoke<string[]>("font_families"),
  /** Splits a placed part into its loose pieces, in plate coordinates. */
  splitModel: (id: number, matrix: number[]) => invoke<ModelInfo[]>("split_model", { id, matrix }),
  /** Writes a sliced G-code, adding the printer's pause command before the layers at `pauses` (mm). */
  saveGcode: (dest: string, gcode?: string, pauses?: number[], machine?: string) => invoke<void>("save_gcode", { dest, gcode, pauses, machine }),
  saveProject: (path: string, objects: { id: number; matrix: number[] }[], app: ProjectFile) => invoke<void>("save_project", { path, objects, app }),
  exportPlate: (path: string, objects: { id: number; matrix: number[] }[]) => invoke<void>("export_plate", { path, objects }),
  /** null when the 3MF has no Brixell settings (open it as models instead). */
  openProject: (path: string) => invoke<{ app: ProjectFile; models: ModelInfo[] } | null>("open_project", { path }),
  findSlicers: (customPath?: string | null) => invoke<SlicerInstall[]>("find_slicers", { customPath }),
  slice: (request: SliceRequest, slicerPath?: string | null) => invoke<SliceResult>("slice", { args: { request, slicerPath } }),
  cancelSlice: () => invoke<void>("cancel_slice"),
  toolpaths: async (gcode?: string) => decodeToolpaths(await invoke<ArrayBuffer>("get_toolpaths", { gcode })),
  /** Drops cached toolpaths, G-code text, and idle engine stage caches in Rust. */
  releasePreviewCache: () => invoke<void>("release_preview_cache"),
  /** G-code lines `from..from+count` (from 1) of the last slice. */
  gcodeLines: (from: number, count: number, gcode?: string) => invoke<string[]>("get_gcode_lines", { from, count, gcode }),
};

/** Errors from Rust arrive as `{ code, detail }`; anything else becomes "unknown". */
export function asAppError(err: unknown): AppError {
  if (err && typeof err === "object" && "code" in err && typeof (err as AppError).code === "string") {
    return err as AppError;
  }
  return { code: "unknown", detail: String(err) };
}

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
}

/** Layout from `Workspace::mesh_bytes`: u32 vertices, u32 triangles, f32 xyz…, u32 abc…. */
export function decodeMesh(buffer: ArrayBuffer): MeshData {
  const view = new DataView(buffer);
  const vertices = view.getUint32(0, true);
  const triangles = view.getUint32(4, true);
  const expected = 8 + vertices * 12 + triangles * 12;
  if (buffer.byteLength !== expected) {
    throw new Error(`mesh buffer is ${buffer.byteLength} bytes, expected ${expected}`);
  }
  // Zero-copy views directly over the IPC ArrayBuffer (offsets are 4-byte aligned).
  return {
    positions: new Float32Array(buffer, 8, vertices * 3),
    indices: new Uint32Array(buffer, 8 + vertices * 12, triangles * 3),
  };
}

/** Layout from `pack_toolpaths`: see apps/desktop/src-tauri/src/workspace.rs. */
export function decodeToolpaths(buffer: ArrayBuffer): LayerPaths[] {
  const view = new DataView(buffer);
  const count = view.getUint32(0, true);
  const layers: LayerPaths[] = new Array<LayerPaths>(count);
  let at = 4;
  for (let i = 0; i < count; i++) {
    const z = view.getFloat32(at, true);
    const n = view.getUint32(at + 4, true);
    const travelSeconds = view.getFloat32(at + 8, true);
    at += 12;
    // Zero-copy typed-array views over the IPC buffer (every section is 4-byte aligned).
    const segments = new Float32Array(buffer, at, n * 4);
    at += n * 16;
    const features = new Uint8Array(buffer, at, n);
    at += n;
    const tools = new Uint8Array(buffer, at, n);
    at += n;
    at = Math.ceil(at / 4) * 4;
    const lines = new Uint32Array(buffer, at, n);
    at += n * 4;
    const seconds = new Float32Array(buffer, at, n);
    at += n * 4;
    const scaled = (invScale: number) => {
      const raw = new Uint16Array(buffer, at, n);
      at += n * 2;
      const out = new Float32Array(n);
      for (let j = 0; j < n; j++) out[j] = raw[j]! * invScale;
      return out;
    };
    const speeds = scaled(0.1);
    const widths = scaled(0.001);
    const heights = scaled(0.001);
    const fans = scaled(0.01);
    const temps = scaled(0.1);
    const flows = scaled(0.01);
    at = Math.ceil(at / 4) * 4;
    layers[i] = { z, segments, features, tools, lines, seconds, travelSeconds, speeds, widths, heights, fans, temps, flows };
  }
  return layers;
}
