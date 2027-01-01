import { invoke } from "@tauri-apps/api/core";
import { t } from "@/i18n";
import type { CalibrationShape } from "./calibration";
import type {
  AppError,
  BoolOp,
  CutPiece,
  TextOptions,
  LayerPaths,
  MachineInfo,
  MadePieces,
  MakerOptions,
  ModelInfo,
  PiecePreview,
  PreviewPaths,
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
  SupportNeed,
  PhotoReading,
} from "./types";
import type { CutOptions } from "./cut/plane";

const loadingMeshes = new Map<number, Promise<MeshData>>();

export const api = {
  printerSetup: (machine?: string) => invoke<PrinterSetup>("get_printer_setup", { machine }),
  openModels: (paths: string[]) => invoke<OpenResult>("open_models", { paths }),
  /** Asked for twice at once (plate and cache), a mesh still travels only once. */
  mesh: (id: number): Promise<MeshData> => {
    const running = loadingMeshes.get(id);
    if (running) return running;
    const load = invoke<ArrayBuffer>("get_mesh", { id })
      .then(decodeMesh)
      .finally(() => loadingMeshes.delete(id));
    loadingMeshes.set(id, load);
    return load;
  },
  meshLod: async (id: number): Promise<MeshData | null> => {
    const buf = await invoke<ArrayBuffer>("get_mesh_lod", { id });
    return buf.byteLength === 0 ? null : decodeMesh(buf);
  },
  removeModel: (id: number) => invoke<void>("remove_model", { id }),
  addPrimitive: (kind: PrimitiveKind, size: number) => invoke<ModelInfo>("add_primitive", { kind, size, name: t.shapes[kind] ?? null }),
  duplicateModel: (id: number) => invoke<ModelInfo>("duplicate_model", { id }),
  repairModel: (id: number) => invoke<{ model: ModelInfo; report: RepairReport }>("repair_model", { id }),
  /** Keeps `share` (0.01–1) of the part's triangles. */
  adaptiveLayers: (id: number, matrix: number[], machine: string, quality: number) =>
    invoke<[number, number][]>("adaptive_layers", { id, matrix, machine, quality }),
  /** The part's thinnest wall in mm as drawn, when under `limit`. */
  thinnestWall: (id: number, limit: number) => invoke<number | null>("thinnest_wall", { id, limit }),
  /** What of the part, standing as in `matrix`, would fall without support in the weakest of `materials` over air. */
  supportNeed: (solids: { id: number; matrix: number[]; negative: boolean }[], angle: number, materials: string[]) =>
    invoke<SupportNeed>("support_need", { solids, angle, materials }),
  simplifyModel: (id: number, share: number) => invoke<ModelInfo>("simplify_model", { id, share }),
  /** Reads the part's file again. */
  reloadModel: (id: number) => invoke<ModelInfo>("reload_model", { id }),
  /** Swaps the part's shape for another file. */
  replaceModel: (path: string) => invoke<ModelInfo>("replace_model", { path }),
  listPrinters: () => invoke<MachineInfo[]>("list_printers"),
  profile: (kind: ProfileKind, name: string) => invoke<ProfileDetail>("get_profile", { kind, name }),
  /** Saves `base` plus `changes` as the user's profile `name` (its own name updates it; another of theirs needs `replace`). */
  saveUserProfile: (kind: ProfileKind, base: string, name: string, changes: Record<string, unknown>, replace = false) =>
    invoke<ProfileDetail>("save_user_profile", { kind, base, name, changes, replace }),
  importProfiles: (path: string, machine: string) =>
    invoke<{ kind: ProfileKind; name: string; base: string; settings: number; scriptsLeftOut: boolean }[]>("import_profiles", { path, machine }),
  /** Settings where two profiles of the same kind differ (null: not set in that one). */
  compareProfiles: (kind: ProfileKind, a: string, b: string) =>
    invoke<{ key: string; a: string | null; b: string | null }[]>("compare_profiles", { kind, a, b }),
  deleteUserProfile: (kind: ProfileKind, name: string) => invoke<void>("delete_user_profile", { kind, name }),
  /** Copies a slice's G-code (by its result's path; the last slice when left out) to `dest`. */
  /** Cuts a placed part at height z (mm above the bed); the new parts are in plate coordinates. */
  /** Bottom half, top half, then any loose pins, in plate coordinates. */
  /** `pin` names the loose pins of dowel connectors. */
  cutModel: (id: number, matrix: number[], options: CutOptions, pin: string) => invoke<CutPiece[]>("cut_model", { id, matrix, options, pin }),
  /** The base part, then each other one joined to it in turn, all where they sit; the result is in plate coordinates. */
  booleanModels: (base: number, matrix: number[], others: { id: number; matrix: number[]; op: BoolOp }[]) =>
    invoke<ModelInfo>("boolean_models", { base, matrix, others }),
  addCalibration: (shape: CalibrationShape, labels: string[], height: number, name: string) =>
    invoke<ModelInfo>("add_calibration", { shape, labels, height, name }),
  addText: (options: TextOptions) => invoke<ModelInfo>("add_text", { options }),
  previewPiece: (options: MakerOptions) => invoke<ArrayBuffer>("preview_piece", { options }).then(decodePiece),
  /** One piece per name; `foot` names the feet of the ones that stand. */
  makePieces: (pieces: MakerOptions[], foot: string) => invoke<MadePieces>("make_pieces", { pieces, foot }),
  fontFamilies: () => invoke<string[]>("font_families"),
  /** Splits a placed part into its loose pieces, in plate coordinates. */
  splitModel: (id: number, matrix: number[]) => invoke<ModelInfo[]>("split_model", { id, matrix }),
  /** Writes a sliced G-code, adding the printer's pause command before the layers at `pauses` (mm). */
  saveGcode: (dest: string, gcode?: string, pauses?: number[], machine?: string) => invoke<void>("save_gcode", { dest, gcode, pauses, machine }),
  openInBambuConnect: (name: string, gcode: string, pauses: number[], machine: string) =>
    invoke<void>("open_in_bambu_connect", { name, gcode, pauses, machine }),
  /** Puts a picture where the next paste finds it: in a chat, a mail, a document. */
  copyPicture: ({ data, width }: ImageData) => invoke<void>("copy_picture", new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { headers: { "x-width": String(width) } }),
  photoReader: () => invoke<"missing" | "signedOut" | "ready">("photo_reader"),
  /** Sends the photo to the AI program the person has on this computer. Only after they said yes. */
  readPrintPhoto: (jpeg: Uint8Array<ArrayBuffer>, language: string) => invoke<PhotoReading>("read_print_photo", jpeg, { headers: { "x-language": language } }),
  stopReadingPhoto: () => invoke<void>("stop_reading_photo"),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  openTranslationHelp: () => invoke<void>("open_translation_help"),
  saveProject: (path: string, objects: { id: number; matrix: number[] }[], app: ProjectFile) => invoke<void>("save_project", { path, objects, app }),
  exportPlate: (path: string, objects: { id: number; matrix: number[] }[]) => invoke<void>("export_plate", { path, objects }),
  /** null when the 3MF has no Brixell settings (open it as models instead). */
  openProject: (path: string) => invoke<{ app: ProjectFile; models: ModelInfo[] } | null>("open_project", { path }),
  /** Links of sites (`brixell://open?url=…`) that wait to be opened; `host` is empty for a broken one. */
  takeOpenLinks: () => invoke<{ url: string; host: string }[]>("take_open_links"),
  /** Fetches the file of a link into a temporary folder. */
  downloadLink: (url: string) => invoke<string>("download_link", { url }),
  findSlicers: (customPath?: string | null) => invoke<SlicerInstall[]>("find_slicers", { customPath }),
  slice: (request: SliceRequest, slicerPath?: string | null, quiet?: boolean) => invoke<SliceResult>("slice", { args: { request, slicerPath, quiet } }),
  cancelSlice: () => invoke<void>("cancel_slice"),
  /** How far the slice in progress is, from 0 to 1. */
  sliceProgress: () => invoke<number>("slice_progress"),
  toolpaths: async (gcode?: string) => decodeToolpaths(await invoke<ArrayBuffer>("get_toolpaths", { gcode })),
  /** PNGs of a slice drawn from its own lines: the whole print and a close-up of the surface. */
  slicePictures: async (gcode: string, colors: string[], width: number, height: number, closeup: number) => {
    const bytes = await invoke<ArrayBuffer>("slice_pictures", { gcode, colors, width, height, closeup });
    const end = 4 + new DataView(bytes).getUint32(0, true);
    const file = (from: number, to: number) => (to > from ? new Blob([bytes.slice(from, to)], { type: "image/png" }) : null);
    return { whole: file(4, end), closeup: file(end, bytes.byteLength) };
  },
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
  /** Four numbers per vertex (the last one unused), ±127 = ±1: curves smooth, real edges sharp. */
  normals?: Int8Array;
}

/** Layout from `Workspace::mesh_bytes`: u32 vertices, u32 triangles, f32 xyz…, u32 abc…, i8 normals xyz0…. */
export function decodeMesh(buffer: ArrayBuffer): MeshData {
  const view = new DataView(buffer);
  const vertices = view.getUint32(0, true);
  const triangles = view.getUint32(4, true);
  const expected = 8 + vertices * 16 + triangles * 12;
  if (buffer.byteLength !== expected) {
    throw new Error(`mesh buffer is ${buffer.byteLength} bytes, expected ${expected}`);
  }
  // Zero-copy views directly over the IPC ArrayBuffer (offsets are 4-byte aligned).
  return {
    positions: new Float32Array(buffer, 8, vertices * 3),
    indices: new Uint32Array(buffer, 8 + vertices * 12, triangles * 3),
    normals: new Int8Array(buffer, 8 + vertices * 12 + triangles * 12, vertices * 4),
  };
}

/** Layout from `preview_piece`: u32 length of a JSON header, the header, then each part's mesh. */
export function decodePiece(buffer: ArrayBuffer): PiecePreview {
  const length = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Omit<PiecePreview, "parts"> & {
    parts: (Omit<PiecePreview["parts"][number], "mesh"> & { bytes: number })[];
  };
  let at = 4 + length;
  const parts = head.parts.map(({ bytes, ...part }) => {
    const mesh = decodeMesh(buffer.slice(at, at + bytes));
    at += bytes;
    return { ...part, mesh };
  });
  return { ...head, parts };
}

/**
 * Layout from `pack_toolpaths` in crates/core/src/preview.rs. Everything stays a view
 * over the received buffer: a big print has millions of moves, so nothing here
 * may loop over them.
 */
export function decodeToolpaths(buffer: ArrayBuffer): PreviewPaths {
  const head = new Uint32Array(buffer, 0, 2);
  const count = head[0]!;
  const total = head[1]!;
  const expected = 32 + count * 12 + total * 33;
  if (buffer.byteLength !== expected) {
    throw new Error(`toolpath buffer is ${buffer.byteLength} bytes, expected ${expected}`);
  }
  const [ox, oy, oz, sx, sy, sz] = new Float32Array(buffer, 8, 6) as unknown as [number, number, number, number, number, number];
  const layerNumbers = new Float32Array(buffer, 32, count * 3);
  const layerEnds = new Uint32Array(buffer, 32, count * 3);
  let at = 32 + count * 12;
  const next = (bytes: number) => {
    const from = at;
    at += bytes;
    return from;
  };
  const beads = new Uint16Array(buffer, next(total * 16), total * 8);
  const lines = new Uint32Array(buffer, next(total * 4), total);
  const seconds = new Float32Array(buffer, next(total * 4), total);
  const speeds = new Uint16Array(buffer, next(total * 2), total);
  const fans = new Uint16Array(buffer, next(total * 2), total);
  const temps = new Uint16Array(buffer, next(total * 2), total);
  const flows = new Uint16Array(buffer, next(total * 2), total);
  const features = new Uint8Array(buffer, next(total), total);

  const layers: LayerPaths[] = new Array<LayerPaths>(count);
  let from = 0;
  for (let i = 0; i < count; i++) {
    const to = layerEnds[i * 3 + 1]!;
    layers[i] = {
      z: layerNumbers[i * 3]!,
      start: from,
      travelSeconds: layerNumbers[i * 3 + 2]!,
      beads: beads.subarray(from * 8, to * 8),
      features: features.subarray(from, to),
      lines: lines.subarray(from, to),
      seconds: seconds.subarray(from, to),
      speeds: speeds.subarray(from, to),
      fans: fans.subarray(from, to),
      temps: temps.subarray(from, to),
      flows: flows.subarray(from, to),
    };
    from = to;
  }
  return { layers, total, beads, features, origin: [ox, oy, oz], step: [sx, sy, sz] };
}
