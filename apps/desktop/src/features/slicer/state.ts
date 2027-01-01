import type { BrimEar } from "./ears/ears";
import { getCurrency, startingPrices } from "@/lib/currency";
import { costOf } from "./cost";
import type { CalibrationExtras } from "./calibration";
import { moveSlots, paintedColors, type ObjectPaint } from "./paint";
import { keepPauses } from "./pauses";
import { DEFAULT_FLUSH, dropSlot, moveFlush, type FlushSettings } from "./flush";
import { bedOf, boxOf, boxOverlaps, findFreeSpot, type Footprint, type Placement } from "./geometry";
import type { Tuning } from "./guide/decide";
import { machineFor, twoNozzles } from "./nozzles";
import { GUIDED_SETTINGS } from "./guide/rules";
import { keepSupportChoice } from "./simple";
import { cleanPlateName } from "./plateNames";
import type { AppError, CostInputs, ModelInfo, ModelOrigin, PlateMarks, PrinterSetup, SettingValue, SliceResult, StrengthId, StrengthPreset } from "./types";

export interface PlateObject extends ModelInfo {
  /** ACE slot that prints it, from 1. */
  filament: number;
  placement: Placement;
  footprint: Footprint;
  /** When it arrived on the plate (performance.now), for the drop-in animation. */
  addedAt: number;
  /** The part this one is a copy of (instances share it), if any. */
  instanceOf?: number;
  /** Origin metadata when imported from the 3D Model Hub. */
  origin?: ModelOrigin;
  /** False keeps it on the plate but out of the slice (Orca's "Printable"). */
  printable?: boolean;
  /** Settings of this part only, over the plate's (Orca's per-object settings). */
  settings?: Record<string, SettingValue>;
  /** Bands of height with their own settings (Orca's height range modifier). */
  ranges?: HeightRange[];
  /** Shapes attached to the part: extra parts, negative parts, modifiers, support blockers and enforcers. */
  volumes?: ObjectVolume[];
  /** Variable layer height: (z mm, layer height mm) going up; missing for the preset's height everywhere. */
  layerHeights?: [number, number][];
  /** Painted support, seams and colours, by triangle of its mesh. */
  paint?: ObjectPaint;
  /** Brim ears put by hand: discs on the first layer that hold its corners down. */
  brimEars?: BrimEar[];
  /** A calibration print: what changes along its height. */
  calibration?: CalibrationExtras;
}

/** What an attached volume does, as Orca's part types. */
export type VolumeKind = "part" | "negative" | "modifier" | "supportBlocker" | "supportEnforcer";

export const VOLUME_KINDS: VolumeKind[] = ["part", "negative", "modifier", "supportBlocker", "supportEnforcer"];

export interface ObjectVolume extends ModelInfo {
  kind: VolumeKind;
  /** Its center from the part's center, in the part's own mm: it moves, turns and grows with the part. */
  offset: [number, number, number];
  /** Degrees around X, Y and Z. */
  rotation: [number, number, number];
  /** Scale along X, Y and Z, 1 = 100%. */
  scale: [number, number, number];
  /** A modifier's settings; empty for the other kinds. */
  settings: Record<string, SettingValue>;
  /** Filament slot of its own, from 1, for a part or a modifier; the part's when missing. */
  filament?: number;
}

export interface HeightRange {
  /** Bottom and top of the band, mm from the plate. */
  from: number;
  to: number;
  settings: Record<string, SettingValue>;
}

/** What `setObjectExtras` can change on a part. */
export type ObjectExtras = Partial<Pick<PlateObject, "settings" | "ranges" | "volumes" | "layerHeights" | "paint" | "brimEars">>;

export interface AceSlot {
  /** Filament profile name. */
  filament: string;
  /** Color shown in the 3D view, as #rrggbb. */
  color: string;
  /** The nozzle that prints it on a printer with two, 0 the left one; missing lets the app choose. */
  nozzle?: number;
}

/** From the layer at `z` mm on, everything prints with ACE slot `slot` (from 1): Orca's "change filament" on the layer slider. */
export interface ColorChange {
  z: number;
  slot: number;
}

export type SliceState =
  /** Pauses and filament changes outlive a cancelled slice. */
  | { status: "idle"; pauses?: number[]; colors?: ColorChange[] }
  /** `changed`: something moved after it started, so the result arrives already out of date. */
  | { status: "slicing"; startedAt: number; changed?: boolean; pauses?: number[]; colors?: ColorChange[] }
  | { status: "done"; result: SliceResult; stale: boolean; pauses?: number[]; colors?: ColorChange[] }
  | { status: "error"; error: AppError; pauses?: number[]; colors?: ColorChange[] };

export type Level = "simple" | "advanced";
export type View = "home" | "hub" | "community" | "plugins" | "prepare" | "preview" | "printer" | "jobs";
/** Tool active on the 3D plate, with Orca's shortcuts (M, R, S, F). */
export type Tool = "select" | "move" | "rotate" | "scale" | "layFace" | "cut" | "measure" | "paint" | "brimEars" | "assemble";

/** The print settings a plate is sliced with. */
export interface PrintSetup {
  process: string;
  overrides: Record<string, SettingValue>;
  tuning: Tuning;
}

export interface SlicerState {
  setup: PrinterSetup | null;
  /** Parts on the plate being edited. */
  objects: PlateObject[];
  /**
   * Every plate of the project. The entry of the current plate is out of date
   * while it is open (`objects` is the truth); read them with allPlates().
   */
  plates: PlateObject[][];
  /** Index of the plate being edited. */
  plate: number;
  /** Each plate's slice, like `plates`: the open plate's entry is out of date (`slice` is the truth). */
  plateSlices: SliceState[];
  /** Each plate's own print settings, or null when it prints with the project's. The open plate's entry is out of date (`process`, `overrides` and `tuning` are the truth); read them with allSetups(). */
  plateSetups: (PrintSetup | null)[];
  /** The name given to each plate; missing or "" for the ones known by their number. */
  plateNames: string[];
  /** The project's print settings while the open plate has its own; read them with sharedSetup(). */
  shared: PrintSetup;
  /** The part the transform panel shows: the last one picked. */
  selectedId: number | null;
  /** Every picked part (Shift or ⌘ click, ⌘A); holds selectedId when there is one. */
  selection: number[];
  /** Print settings of the open plate: its own, or the project's. */
  process: string;
  overrides: Record<string, SettingValue>;
  /** Temperatures, fan and cooling Brix set for this print, by filament profile. */
  tuning: Tuning;
  level: Level;
  slots: AceSlot[];
  /** Purge between slots (Orca's "Flushing volumes"). */
  flush: FlushSettings;
  /** No ACE or AMS: the print stops at every filament change and the person swaps the spool. A choice of the app, not of the project. */
  manualSwap: boolean;
  cost: CostInputs;
  slice: SliceState;
  view: View;
  tool: Tool;
  history: History;
}

/** What undo and redo bring back: the plate and the print settings. */
export interface Snapshot {
  objects: PlateObject[];
  plates: PlateObject[][];
  plate: number;
  plateSetups: (PrintSetup | null)[];
  plateNames: string[];
  shared: PrintSetup;
  selectedId: number | null;
  selection: number[];
  process: string;
  overrides: Record<string, SettingValue>;
  tuning: Tuning;
  slots: AceSlot[];
  flush: FlushSettings;
}

export interface History {
  past: Snapshot[];
  future: Snapshot[];
  /** Last change, so quick repeats (arrow keys on a field) become one undo step. */
  last: { key: string; at: number } | null;
}

/** Steps kept for undo. */
export const HISTORY_LIMIT = 40;
/** Changes to the same thing closer than this merge into one step. */
const MERGE_MS = 700;

/** The Kobra 4 Combo's ACE holds four spools. */
export const ACE_SLOTS = 4;
/** Two ACE boxes chained, as Anycubic Slicer Next allows. */
export const MAX_SLOTS = 8;
export const SLOT_COLORS = ["#f2f2f2", "#d9480f", "#1c7ed6", "#2b8a3e", "#f59f00", "#ae3ec9", "#212529", "#e64980"];

export const DEFAULT_COST: CostInputs = {
  pricePerKg: [100, 100, 100, 100],
  printerWatts: 150,
  energyPriceKwh: 0.9,
  printerPrice: 3500,
  printerLifetimeHours: 5000,
  failureRate: 0.05,
};

/** What the costs start from in each currency. */
export function startingCost(currency = getCurrency()): CostInputs {
  const { pricePerKg = 100, ...prices } = startingPrices(currency) ?? {};
  return { ...DEFAULT_COST, ...prices, pricePerKg: DEFAULT_COST.pricePerKg.map(() => pricePerKg) };
}

export const isStartingCost = (cost: CostInputs): boolean => JSON.stringify(startingCost()) === JSON.stringify({ ...startingCost(), ...cost });

export function initialState(cost: CostInputs = DEFAULT_COST): SlicerState {
  return {
    setup: null,
    objects: [],
    plates: [[]],
    plate: 0,
    plateSlices: [{ status: "idle" }],
    plateSetups: [null],
    plateNames: [],
    shared: { process: "", overrides: {}, tuning: {} },
    selectedId: null,
    selection: [],
    process: "",
    overrides: {},
    tuning: {},
    level: "simple",
    slots: [],
    flush: DEFAULT_FLUSH,
    manualSwap: false,
    cost,
    slice: { status: "idle" },
    view: "home",
    tool: "move",
    history: { past: [], future: [], last: null },
  };
}

export type Action =
  /** `edited`: a profile the user saved over, so what was sliced with it is out of date. */
  | { type: "setupLoaded"; setup: PrinterSetup; edited?: string }
  | {
      type: "objectsAdded";
      objects: PlateObject[];
      /** A part that makes room for the new ones, in the same undo step. */
      moved?: { id: number; placement: Placement; footprint: Footprint };
    }
  | { type: "select"; id: number | null; additive?: boolean }
  | { type: "selectAll" }
  /** Box selection: replaces the selection, or adds to it when additive. */
  | { type: "selectMany"; ids: number[]; additive?: boolean }
  | { type: "removeMany"; ids: number[] }
  | { type: "place"; id: number; placement: Placement; footprint: Footprint }
  | { type: "setObjectFilament"; ids: number[]; filament: number }
  | { type: "setPrintable"; ids: number[]; printable: boolean }
  /** A part's own settings, height ranges or attached volumes. */
  | { type: "setObjectExtras"; id: number; extras: ObjectExtras; footprint?: Footprint }
  /** Paint of one or more parts at once (one undo step), with their filament when a painting idea picks it. */
  | { type: "setPaints"; items: { id: number; paint: ObjectPaint | undefined; filament?: number }[] }
  | { type: "remove"; id: number }
  /** `level`: picked for its layer height, so a layer height set by hand goes. */
  | { type: "setProcess"; process: string; level?: boolean }
  | { type: "setOverride"; id: string; value: SettingValue }
  | { type: "setOverrides"; values: Record<string, SettingValue> }
  /** One fix of the print doctor: settings and filament values together, in one undo step. */
  | { type: "treat"; values: Record<string, SettingValue>; tuning: Tuning }
  | { type: "clearOverride"; id: string }
  /** The open plate gets print settings of its own, starting as they are now or as plate `from` has them. */
  | { type: "ownSetup"; from?: number }
  /** The open plate prints with the project's settings again. */
  | { type: "shareSetup" }
  /** One filament goes back to its profile; `everywhere` on every plate, not only where the open one's settings apply. */
  | { type: "clearTuning"; filament: string; everywhere?: boolean }
  /** A whole preset in place of the current settings; its filament goes to the slots with the same material. */
  | { type: "useSetup"; process: string; filament?: string }
  | { type: "setLevel"; level: Level }
  | { type: "setSlot"; slot: number; patch: Partial<AceSlot> }
  /** A new slot at the end; `copy` (from 0) starts it as that slot. */
  | { type: "addSlot"; copy?: number }
  /** Takes a slot (from 0) away; its parts move to slot 1. */
  | { type: "removeSlot"; slot: number }
  /** Slots read from the printer's ACE. */
  | { type: "syncSlots"; slots: AceSlot[] }
  /** Moves the plate's slots (from 0) to `places`, with everything that names them, and sets what each place has. */
  | { type: "placeSlots"; places: number[]; slots: AceSlot[] }
  | { type: "setFlush"; flush: FlushSettings }
  | { type: "setManualSwap"; on: boolean }
  /** A plugin that takes part in the slice changed: every plate has to be sliced again. */
  | { type: "pluginsChanged" }
  | { type: "setCost"; cost: CostInputs }
  | { type: "sliceStarted"; at: number }
  /** `at` is the start time of the slice that ended: its result goes to that plate, whichever is open now. */
  | { type: "sliceDone"; result: SliceResult; at?: number }
  | { type: "sliceFailed"; error: AppError; at?: number }
  | { type: "sliceCancelled"; at?: number }
  | { type: "setView"; view: View }
  | { type: "setPauses"; pauses: number[] }
  /** Filament changes on the open plate's preview; the slice goes out of date until it is sliced again. */
  | { type: "setColorChanges"; colors: ColorChange[] }
  | { type: "setTool"; tool: Tool }
  | {
      type: "placeMany";
      places: { id: number; placement: Placement; footprint: Footprint }[];
      /** Settings that go with the new places, in the same undo step. */
      values?: Record<string, SettingValue>;
    }
  /** One of Brix's options, whole: preset, settings and places, with its slice when it is ready. */
  | ({ type: "useRecipe"; result?: SliceResult } & RecipeChoice)
  /** A part cut in two: its pieces take its place (one undo step). */
  /** Puts `parts` where `id` (and the `also` parts) were: cut, split, boolean. */
  | { type: "cutDone"; id: number; parts: PlateObject[]; also?: number[] }
  /** Parts put together or taken apart: the plate as it is after, with `id` selected. */
  | { type: "regrouped"; objects: PlateObject[]; id: number }
  | { type: "addPlate" }
  /** An empty name goes back to the plate's number. */
  | { type: "renamePlate"; index: number; name: string }
  /** `part` is selected on it: it was clicked while its plate was closed. */
  | { type: "selectPlate"; index: number; part?: number }
  /** Removes the plate and its parts; the last plate is emptied instead. */
  | { type: "removePlate"; index: number }
  /**
   * `plate` equal to the plate count puts them on a new plate. They leave `from`, the open plate when it is
   * missing. `spots` is where each was dropped, in the millimetres of its new plate; without one it keeps
   * its place. `open` goes along with them: their new plate opens with them selected.
   */
  | { type: "moveToPlate"; ids: number[]; plate: number; from?: number; spots?: Record<number, { x: number; y: number }>; open?: boolean }
  /** Slicing a plate that is not open ("Fatiar todas"); it ends with sliceDone, sliceFailed or sliceCancelled. */
  | { type: "plateSliceStarted"; plate: number; at: number }
  /** `marks` are the pauses and filament changes of each plate. */
  | { type: "projectLoaded"; plates: PlateObject[][]; marks?: PlateMarks[]; process: string; overrides: Record<string, SettingValue>; slots: AceSlot[]; tuning?: Tuning; flush?: FlushSettings }
  /** `plate` is the one left open; missing means the first. */
  | { type: "platesImported"; plates: PlateObject[][]; plate?: number }
  /** Part `id` got a new shape (repair, simplify, reload, replace); `model` has its own id, so undo finds the old shape. */
  | { type: "modelRepaired"; id: number; model: ModelInfo; footprint: Footprint }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "restoreSession"; session: SlicerState };

/** Whether the plate can use more than one filament: with an ACE or AMS, or swapping by hand. */
export function severalFilaments(s: Pick<SlicerState, "setup" | "manualSwap">): boolean {
  return s.manualSwap || (s.setup?.machine.multiMaterial ?? false);
}

export interface RecipeChoice {
  process: string;
  values: Record<string, SettingValue>;
  tuning: Tuning;
  places: { id: number; placement: Placement; footprint: Footprint }[];
}

/** The project as it would be with a recipe. Settings Brix does not decide stay as the person left them. */
export function withRecipe(state: SlicerState, { process, values, tuning, places }: RecipeChoice): SlicerState {
  const guided = new Set<string>(GUIDED_SETTINGS);
  const kept = Object.entries(state.overrides).filter(([id]) => !guided.has(id));
  const byId = new Map(places.map((p) => [p.id, p]));
  return {
    ...state,
    process,
    overrides: { ...Object.fromEntries(kept), ...values },
    tuning,
    objects: state.objects.map((o) => {
      const p = byId.get(o.id);
      return p ? { ...o, placement: p.placement, footprint: p.footprint } : o;
    }),
  };
}

/** Pauses set on a plate's preview; they carry over when it is sliced again. */
export function pausesOf(slice: SliceState): number[] {
  return slice.pauses ?? [];
}

/** Filament changes set on a plate's preview; they carry over when it is sliced again. */
export function colorsOf(slice: SliceState): ColorChange[] {
  return slice.colors ?? [];
}

/** The pauses and color change fields, left out when there are none. */
function carry(pauses: number[], colors: ColorChange[] = []): { pauses?: number[]; colors?: ColorChange[] } {
  return { ...(pauses.length > 0 ? { pauses } : {}), ...(colors.length > 0 ? { colors } : {}) };
}

/** The name, pauses, filament changes and own settings of every plate, as a project file keeps them. */
export function plateMarks(s: Pick<SlicerState, "slice" | "plateSlices" | "plate" | "plateNames" | SetupKeys>): PlateMarks[] {
  const setups = allSetups(s);
  return allSlices(s).map((slice, i) => ({ ...carry(pausesOf(slice), colorsOf(slice)), ...(setups[i] ? { setup: setups[i] } : {}), ...(s.plateNames[i] ? { name: s.plateNames[i] } : {}) }));
}

type SetupKeys = "plateSetups" | "shared" | "process" | "overrides" | "tuning";
type WithSetups = Pick<SlicerState, "plate" | SetupKeys>;

const openSetup = ({ process, overrides, tuning }: PrintSetup): PrintSetup => ({ process, overrides, tuning });

/** Whether the open plate has print settings of its own. */
export const hasOwnSetup = (s: Pick<SlicerState, "plate" | "plateSetups">): boolean => Boolean(s.plateSetups[s.plate]);

/** The project's print settings, for every plate without its own. */
export const sharedSetup = (s: WithSetups): PrintSetup => (hasOwnSetup(s) ? s.shared : openSetup(s));

/** Every plate's own print settings, the open one included; null for the ones that follow the project. */
export function allSetups(s: WithSetups): (PrintSetup | null)[] {
  return s.plateSetups.map((own, i) => (own && i === s.plate ? openSetup(s) : own));
}

/** The print settings plate `index` is sliced with. */
export const setupOf = (s: WithSetups, index: number): PrintSetup => allSetups(s)[index] ?? sharedSetup(s);

/** The state as plate `index` is sliced: with that plate's print settings. */
export const withSetupOf = (s: SlicerState, index: number): SlicerState => (index === s.plate ? s : { ...s, ...setupOf(s, index) });

export const sameSetup = (a: PrintSetup, b: PrintSetup): boolean => {
  const sorted = (v: object) => Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1));
  const key = (x: PrintSetup) => JSON.stringify([x.process, sorted(x.overrides), sorted(x.tuning)]);
  return key(a) === key(b);
};

/** The print settings with plate `plate` open and `setups` as every plate's own. */
function enterPlate(state: WithSetups, setups: (PrintSetup | null)[], plate: number): Pick<SlicerState, SetupKeys> {
  const shared = sharedSetup(state);
  return { shared, plateSetups: setups, ...(setups[plate] ?? shared) };
}

/** The same change on the project's print settings and on every plate's own. */
function mapSetups(state: WithSetups, change: (setup: PrintSetup) => PrintSetup): Pick<SlicerState, SetupKeys> {
  return { ...change(openSetup(state)), shared: change(state.shared), plateSetups: state.plateSetups.map((own) => own && change(own)) };
}

/** Anything that changes what would be printed makes the slice out of date, also one still running. */
function outdated(slice: SliceState): SliceState {
  if (slice.status === "done") return slice.stale ? slice : { ...slice, stale: true };
  if (slice.status === "slicing") return slice.changed ? slice : { ...slice, changed: true };
  // What went wrong may be just what changed: the next slice says.
  if (slice.status === "error") return { status: "idle", ...carry(pausesOf(slice), colorsOf(slice)) };
  return slice;
}

function stale(state: SlicerState): SliceState {
  return outdated(state.slice);
}

/** A part whose settings or shape follow its height: turning it over would put them in the wrong place. */
export function keepsUpright(o: PlateObject): boolean {
  return o.calibration !== undefined || (o.ranges?.length ?? 0) > 0 || (o.layerHeights?.length ?? 0) > 0;
}

/** Print settings changed: out of date are the open plate and, when they are the project's, every plate that follows it. */
function staleSetup(state: SlicerState): Pick<SlicerState, "slice" | "plateSlices"> {
  if (hasOwnSetup(state)) return { slice: outdated(state.slice), plateSlices: state.plateSlices };
  return { slice: outdated(state.slice), plateSlices: state.plateSlices.map((sl, i) => (state.plateSetups[i] ? sl : outdated(sl))) };
}

/** Filaments and models count for every plate, not only the open one. */
function staleAll(state: SlicerState): Pick<SlicerState, "slice" | "plateSlices"> {
  return { slice: outdated(state.slice), plateSlices: state.plateSlices.map(outdated) };
}

/** Every plate's parts, the open one included. */
export function allPlates(s: Pick<SlicerState, "objects" | "plates" | "plate">): PlateObject[][] {
  return s.plates.map((p, i) => (i === s.plate ? s.objects : p));
}

/** Every plate's slice, the open one included. */
export function allSlices(s: Pick<SlicerState, "slice" | "plateSlices" | "plate">): SliceState[] {
  return s.plateSlices.map((p, i) => (i === s.plate ? s.slice : p));
}

const IDLE: SliceState = { status: "idle" };

/** A finished slice with today's prices: they don't change what is printed, so it stays up to date. */
function priced(slice: SliceState, cost: CostInputs): SliceState {
  return slice.status === "done" ? { ...slice, result: { ...slice.result, cost: costOf(slice.result.summary, cost) } } : slice;
}

/** A slice that ended, with the pauses and filament changes set on it. */
function ended(slice: SliceState, action: Extract<Action, { type: "sliceDone" | "sliceFailed" | "sliceCancelled" }>): SliceState {
  const pauses = pausesOf(slice);
  const colors = colorsOf(slice);
  if (action.type === "sliceCancelled") return { status: "idle", ...carry(pauses, colors) };
  if (action.type === "sliceFailed") return { status: "error", error: action.error, ...carry(pauses, colors) };
  return {
    status: "done",
    result: action.result,
    stale: slice.status === "slicing" && slice.changed === true,
    ...carry(keepPauses(pauses, action.result.summary?.maxZ ?? Infinity), colors),
  };
}

/** Opens plate `index`, keeping the parts, the slice and the settings of the one being left. */
function openPlate(state: SlicerState, plates: PlateObject[][], slices: SliceState[], setups: (PrintSetup | null)[], index: number): SlicerState {
  const plate = Math.min(Math.max(index, 0), plates.length - 1);
  return {
    ...state,
    plates,
    plate,
    plateSlices: slices,
    ...enterPlate(state, setups, plate),
    objects: plates[plate] ?? [],
    selectedId: null,
    selection: [],
    slice: slices[plate] ?? IDLE,
    view: state.view === "home" ? "home" : state.view === "preview" && slices[plate]?.status === "done" ? "preview" : "prepare",
  };
}

/** With these parts of the open plate selected. */
function withSelected(state: SlicerState, ids: number[]): SlicerState {
  const selection = ids.filter((id) => state.objects.some((o) => o.id === id));
  return { ...state, selection, selectedId: selection.at(-1) ?? null };
}

function snapshot(s: SlicerState): Snapshot {
  return {
    objects: s.objects,
    plates: s.plates,
    plate: s.plate,
    plateSetups: s.plateSetups,
    plateNames: s.plateNames,
    shared: s.shared,
    selectedId: s.selectedId,
    selection: s.selection,
    process: s.process,
    overrides: s.overrides,
    tuning: s.tuning,
    slots: s.slots,
    flush: s.flush,
  };
}

function restore(state: SlicerState, snap: Snapshot): SlicerState {
  const ids = new Set(snap.objects.map((o) => o.id));
  const selectedId = snap.selectedId !== null && ids.has(snap.selectedId) ? snap.selectedId : null;
  // Same plates: every slice is just out of date. Plates added or removed: each
  // plate that is still there keeps its own.
  const samePlates = snap.plates.length === state.plates.length && snap.plate === state.plate;
  const now = allPlates(state);
  const kept = (p: PlateObject[]): SliceState => {
    const slice = allSlices(state)[p.length > 0 ? now.indexOf(p) : -1] ?? IDLE;
    // A slice still running answers by plate number, which may be another plate now.
    return slice.status === "slicing" ? { status: "idle", ...carry(pausesOf(slice), colorsOf(slice)) } : slice;
  };
  const slices = samePlates ? allSlices(state) : allPlates(snap).map(kept);
  const back = {
    ...state,
    ...snap,
    selectedId,
    selection: snap.selection.filter((id) => ids.has(id)),
    slice: outdated(slices[snap.plate] ?? IDLE),
    plateSlices: slices.map(outdated),
  };
  // Undone past a change of printer, the quality and the filaments are still this one's.
  const { setup } = state;
  if (!setup) return back;
  return {
    ...back,
    ...mapSetups(back, (own) => ({ ...own, process: known(own.process, setup.processes) ?? setup.defaultProcess })),
    slots: slotsOn(back.slots, setup),
  };
}

/** Undo key of an action that changes the plate or the settings; null for the rest. */
function undoKey(action: Action): string | null {
  switch (action.type) {
    case "objectsAdded":
    case "remove":
    case "removeMany":
    case "projectLoaded":
    case "platesImported":
    case "modelRepaired":
    case "placeMany":
    case "cutDone":
    case "addPlate":
    case "renamePlate":
    case "removePlate":
    case "setProcess":
    case "setOverrides":
    case "useSetup":
    case "setFlush":
      // Quick repeats merge, so clearing the plate is one undo step.
      return `${action.type}:once`;
    case "place":
      return `place:${action.id}`;
    case "setObjectFilament":
      return `filament:${action.ids.join()}`;
    case "setPrintable":
      return `printable:${action.ids.join()}:${action.printable}`;
    case "setObjectExtras":
      return `extras:${action.id}`;
    case "setOverride":
    case "clearOverride":
      return `override:${action.id}`;
    case "setSlot":
      return `slot:${action.slot}:${Object.keys(action.patch).join()}`;
    case "addSlot":
    case "removeSlot":
    case "syncSlots":
    case "placeSlots":
    case "useRecipe":
    case "treat":
    case "setPaints":
    case "ownSetup":
    case "shareSetup":
    case "regrouped":
    case "moveToPlate":
      return `${action.type}:${Date.now()}`;
    default:
      return null;
  }
}

/** Ids of every model the history can still bring back, besides those on the plate. */
export function idsInHistory(state: SlicerState): Set<number> {
  const ids = new Set<number>();
  for (const s of [state, ...state.history.past, ...state.history.future])
    for (const plate of allPlates(s))
      for (const o of plate) {
        ids.add(o.id);
        for (const v of o.volumes ?? []) ids.add(v.id);
      }
  return ids;
}

/** A plate with more parts on it: each keeps its spot, or takes a free one where another part already is. */
function joined(plate: PlateObject[], moving: PlateObject[], setup: PrinterSetup | null): PlateObject[] {
  if (plate.length === 0 || !setup) return [...plate, ...moving];
  const taken = plate.map(boxOf);
  const fits = new Set(moving.filter((o) => !boxOverlaps(o.placement.x, o.placement.y, o.footprint, taken, 0)));
  for (const o of fits) taken.push(boxOf(o));
  const parts = moving.map((o) => {
    if (fits.has(o)) return o;
    const at = findFreeSpot(o.footprint, taken, bedOf(setup.machine));
    const part = { ...o, placement: { ...o.placement, ...at } };
    taken.push(boxOf(part));
    return part;
  });
  return [...plate, ...parts];
}

/** Every change ends here: which part of the bed is free follows the nozzles in use. */
export function reducer(state: SlicerState, action: Action): SlicerState {
  const next = reduce(state, action);
  if (next === state || !next.setup) return next;
  const machine = machineFor(next, next.objects, colorsOf(next.slice));
  return machine === next.setup.machine ? next : { ...next, setup: { ...next.setup, machine } };
}

function reduce(state: SlicerState, action: Action): SlicerState {
  if (action.type === "restoreSession") {
    const swapChanged = action.session.manualSwap !== state.manualSwap;
    const session = {
      ...action.session,
      cost: state.cost,
      level: state.level,
      manualSwap: state.manualSwap,
      ...(swapChanged ? staleAll(action.session) : {}),
    };
    // A tab keeps the printer it was set up for; on the same printer, it gets the profiles as they are now.
    const own = session.setup !== null && session.setup.machine.name !== state.setup?.machine.name;
    if (own || !state.setup) return { ...session, setup: session.setup ?? state.setup };
    return session.setup === state.setup ? session : withSetup(session, state.setup);
  }
  if (action.type === "undo") {
    const prev = state.history.past.at(-1);
    if (!prev) return state;
    const next = restore(state, prev);
    return {
      ...next,
      history: {
        past: state.history.past.slice(0, -1),
        future: [snapshot(state), ...state.history.future],
        last: null,
      },
    };
  }
  if (action.type === "redo") {
    const [following, ...rest] = state.history.future;
    if (!following) return state;
    const next = restore(state, following);
    return {
      ...next,
      history: {
        past: [...state.history.past, snapshot(state)],
        future: rest,
        last: null,
      },
    };
  }
  const next = apply(state, action);
  const key = undoKey(action);
  if (key === null || next === state) return next;
  const changed =
    next.objects !== state.objects ||
    next.plates !== state.plates ||
    next.plateSetups !== state.plateSetups ||
    next.plateNames !== state.plateNames ||
    next.process !== state.process ||
    next.overrides !== state.overrides ||
    next.slots !== state.slots ||
    next.flush !== state.flush;
  if (!changed) return next;
  const now = Date.now();
  const merge = state.history.last !== null && state.history.last.key === key && now - state.history.last.at < MERGE_MS;
  const past = merge ? state.history.past : [...state.history.past, snapshot(state)].slice(-HISTORY_LIMIT);
  return { ...next, history: { past, future: [], last: { key, at: now } } };
}

/** `name`, when the printer has it. */
const known = (name: string | undefined, list: { name: string }[]) => (name && list.some((x) => x.name === name) ? name : undefined);

/**
 * This filament on a printer, or the one that stands in for it when the printer
 * has none by that name: the same material first, so PETG never becomes PLA
 * while there is another PETG.
 */
export function filamentOn(name: string | undefined, setup: PrinterSetup, material?: string): string {
  if (!name) return setup.defaultFilament;
  if (setup.filaments.length === 0 || known(name, setup.filaments)) return name;
  const same = material && setup.filaments.find((f) => f.material === material);
  if (same) return same.name;
  // Only the name is left (another computer's profile): the longest material in it, so PLA-CF is not taken for PLA.
  const words = ` ${name.toUpperCase().replace(/[^A-Z0-9-]+/g, " ")} `;
  const [named] = setup.filaments.filter((f) => f.material && words.includes(` ${f.material.toUpperCase()} `)).sort((a, b) => b.material.length - a.material.length);
  return named?.name ?? setup.defaultFilament;
}

/** The slots with filaments this printer has; the same list when it has them all. */
function slotsOn(slots: AceSlot[], setup: PrinterSetup | null): AceSlot[] {
  if (!setup) return slots;
  const next = slots.map((s) => {
    const filament = filamentOn(s.filament, setup);
    return filament === s.filament ? s : { ...s, filament };
  });
  return next.every((s, i) => s === slots[i]) ? slots : next;
}

/** The state on another printer, or on this one after its profiles changed. */
function withSetup(state: SlicerState, setup: PrinterSetup, edited?: string): SlicerState {
  const material = (name?: string) => state.setup?.filaments.find((f) => f.name === name)?.material;
  // A filament or preset the user deleted, or one the new printer lacks, gives its place to another.
  const slots = Array.from({ length: Math.min(MAX_SLOTS, Math.max(ACE_SLOTS, state.slots.length)) }, (_, i) => ({
    filament: filamentOn(state.slots[i]?.filament, setup, material(state.slots[i]?.filament)),
    color: state.slots[i]?.color ?? SLOT_COLORS[i] ?? "#cccccc",
    ...(state.slots[i]?.nozzle !== undefined && twoNozzles(setup.machine) ? { nozzle: state.slots[i].nozzle } : {}),
  }));
  const next = {
    ...state,
    setup,
    ...mapSetups(state, (own) => ({ ...own, process: known(own.process, setup.processes) ?? setup.defaultProcess })),
    slots,
  };
  const before = state.setup?.machine;
  if (!before) return next;
  if (before.name === setup.machine.name) {
    const processes = (s: SlicerState) => [sharedSetup(s), ...allSetups(s)].map((own) => own?.process);
    const swapped = processes(next).some((name, i) => name !== processes(state)[i]) || state.slots.some((s, i) => s.filament !== slots[i]?.filament);
    const inUse = edited !== undefined && [before.name, ...processes(state), ...state.slots.map((s) => s.filament)].includes(edited);
    return swapped || inUse ? { ...next, ...staleAll(state) } : next;
  }
  // What a filament takes depends on the printer's nozzle and bed.
  Object.assign(next, mapSetups(next, (own) => ({ ...own, tuning: {} })));
  // Heights and widths were chosen for a nozzle of that size.
  if (before.nozzleDiameter !== setup.machine.nozzleDiameter) {
    const kept = (v: PrintSetup["overrides"]) => Object.fromEntries(Object.entries(v).filter(([id]) => !/(^|_)(layer_height|layer_print_height|line_width)$/.test(id)));
    Object.assign(next, mapSetups(next, (own) => ({ ...own, overrides: kept(own.overrides) })));
  }
  // Another printer: what was sliced is not for it, and the parts keep their place from the middle of the bed.
  const dx = (setup.machine.bedSize[0] - before.bedSize[0]) / 2;
  const dy = (setup.machine.bedSize[1] - before.bedSize[1]) / 2;
  const move = (objects: PlateObject[]) =>
    dx === 0 && dy === 0 ? objects : objects.map((o) => ({ ...o, placement: { ...o.placement, x: o.placement.x + dx, y: o.placement.y + dy } }));
  return { ...next, objects: move(state.objects), plates: state.plates.map(move), slice: outdated(state.slice), plateSlices: state.plateSlices.map(outdated) };
}

function apply(state: SlicerState, action: Action): SlicerState {
  switch (action.type) {
    case "setManualSwap":
      return action.on === state.manualSwap ? state : { ...state, manualSwap: action.on, ...staleAll(state) };
    case "setupLoaded":
      return withSetup(state, action.setup, action.edited);
    case "objectsAdded":
      return {
        ...state,
        objects: [
          ...state.objects.map((o) => (o.id === action.moved?.id ? { ...o, placement: action.moved.placement, footprint: action.moved.footprint } : o)),
          ...action.objects,
        ],
        selectedId: action.objects.at(-1)?.id ?? state.selectedId,
        selection: action.objects.length > 0 ? action.objects.map((o) => o.id) : state.selection,
        slice: stale(state),
        view: "prepare",
      };
    case "select": {
      if (action.id === null) return { ...state, selectedId: null, selection: [] };
      if (!action.additive) return { ...state, selectedId: action.id, selection: [action.id] };
      if (state.selection.includes(action.id)) {
        const selection = state.selection.filter((id) => id !== action.id);
        return { ...state, selection, selectedId: selection.at(-1) ?? null };
      }
      return { ...state, selectedId: action.id, selection: [...state.selection, action.id] };
    }
    case "selectMany": {
      const base = action.additive ? state.selection : [];
      const selection = [...base, ...action.ids.filter((id) => !base.includes(id))];
      return { ...state, selection, selectedId: selection.at(-1) ?? null };
    }
    case "selectAll": {
      const selection = state.objects.map((o) => o.id);
      return { ...state, selection, selectedId: selection.at(-1) ?? null };
    }
    case "removeMany": {
      const gone = new Set(action.ids);
      if (!state.objects.some((o) => gone.has(o.id))) return state;
      const selection = state.selection.filter((id) => !gone.has(id));
      return {
        ...state,
        objects: state.objects.filter((o) => !gone.has(o.id)),
        selection,
        selectedId: state.selectedId !== null && gone.has(state.selectedId) ? (selection.at(-1) ?? null) : state.selectedId,
        slice: stale(state),
      };
    }
    case "place":
      return {
        ...state,
        objects: state.objects.map((o) => (o.id === action.id ? { ...o, placement: action.placement, footprint: action.footprint } : o)),
        slice: stale(state),
      };
    case "setPrintable":
      return {
        ...state,
        objects: state.objects.map((o) => (action.ids.includes(o.id) ? { ...o, printable: action.printable } : o)),
        slice: stale(state),
      };
    case "setObjectExtras":
      return {
        ...state,
        objects: state.objects.map((o) => (o.id === action.id ? { ...o, ...action.extras, footprint: action.footprint ?? o.footprint } : o)),
        slice: stale(state),
      };
    case "setPaints": {
      const items = new Map(action.items.map((i) => [i.id, i]));
      return {
        ...state,
        objects: state.objects.map((o) => {
          const item = items.get(o.id);
          return item ? { ...o, paint: item.paint, filament: item.filament ?? o.filament } : o;
        }),
        slice: stale(state),
      };
    }
    case "setObjectFilament":
      return {
        ...state,
        objects: state.objects.map((o) => (action.ids.includes(o.id) ? { ...o, filament: action.filament } : o)),
        slice: stale(state),
      };
    case "remove": {
      const objects = state.objects.filter((o) => o.id !== action.id);
      return {
        ...state,
        objects,
        selectedId: state.selectedId === action.id ? null : state.selectedId,
        selection: state.selection.filter((id) => id !== action.id),
        slice: stale(state),
      };
    }
    case "setProcess": {
      // A new quality preset keeps the user's own changes.
      const { layer_height, ...others } = state.overrides;
      const overrides = action.level && layer_height !== undefined ? others : state.overrides;
      return { ...state, process: action.process, overrides, ...staleSetup(state) };
    }
    case "setOverride":
      return {
        ...state,
        overrides: { ...state.overrides, [action.id]: action.value },
        ...staleSetup(state),
      };
    case "setOverrides":
      return {
        ...state,
        overrides: { ...state.overrides, ...action.values },
        ...staleSetup(state),
      };
    case "treat": {
      const tuning = { ...state.tuning };
      for (const [name, own] of Object.entries(action.tuning)) tuning[name] = { ...tuning[name], ...own };
      return { ...state, overrides: { ...state.overrides, ...action.values }, tuning, ...staleSetup(state) };
    }
    case "clearOverride": {
      const overrides = { ...state.overrides };
      delete overrides[action.id];
      return { ...state, overrides, ...staleSetup(state) };
    }
    case "ownSetup": {
      const from = action.from;
      if (from === undefined ? hasOwnSetup(state) : from === state.plate || from < 0 || from >= state.plates.length) return state;
      const now = openSetup(state);
      const setup = from === undefined ? now : setupOf(state, from);
      const setups = state.plates.map((_, i) => (i === state.plate ? setup : (state.plateSetups[i] ?? null)));
      return { ...state, ...enterPlate(state, setups, state.plate), slice: sameSetup(now, setup) ? state.slice : stale(state) };
    }
    case "shareSetup": {
      if (!hasOwnSetup(state)) return state;
      const setups = state.plateSetups.map((own, i) => (i === state.plate ? null : own));
      return { ...state, ...enterPlate(state, setups, state.plate), slice: sameSetup(openSetup(state), state.shared) ? state.slice : stale(state) };
    }
    case "clearTuning": {
      const without = (all: Tuning) => Object.fromEntries(Object.entries(all).filter(([name]) => name !== action.filament));
      if (action.everywhere) return { ...state, ...mapSetups(state, (own) => ({ ...own, tuning: without(own.tuning) })), ...staleAll(state) };
      return { ...state, tuning: without(state.tuning), ...staleSetup(state) };
    }
    case "useSetup": {
      const material = (name: string | undefined) => state.setup?.filaments.find((f) => f.name === name)?.material;
      const wanted = material(action.filament);
      const slots =
        action.filament && wanted ? state.slots.map((s) => (material(s.filament) === wanted ? { ...s, filament: action.filament! } : s)) : state.slots;
      return { ...state, process: action.process, overrides: {}, tuning: {}, slots, ...(slots === state.slots ? staleSetup(state) : staleAll(state)) };
    }
    case "setLevel":
      return { ...state, level: action.level };
    case "setSlot":
      return {
        ...state,
        slots: state.slots.map((s, i) => (i === action.slot ? { ...s, ...action.patch } : s)),
        ...(action.patch.filament || "nozzle" in action.patch ? staleAll(state) : {}),
      };
    case "addSlot": {
      if (!state.setup || state.slots.length >= MAX_SLOTS) return state;
      const from = action.copy !== undefined ? state.slots[action.copy] : undefined;
      const n = state.slots.length;
      const slot: AceSlot = from ? { ...from } : { filament: state.slots[n - 1]?.filament ?? state.setup.defaultFilament, color: SLOT_COLORS[n] ?? "#cccccc" };
      return { ...state, slots: [...state.slots, slot] };
    }
    case "removeSlot": {
      const k = action.slot + 1;
      if (state.slots.length <= 1 || action.slot < 0 || action.slot >= state.slots.length) return state;
      const move = (f: number) => (f === k ? 1 : f > k ? f - 1 : f);
      return {
        ...withMovedSlots(state, move, k),
        slots: state.slots.filter((_, i) => i !== action.slot),
        flush: dropSlot(state.flush, action.slot),
      };
    }
    case "placeSlots": {
      const { slots } = action;
      const n = Math.min(MAX_SLOTS, Math.max(slots.length, state.slots.length));
      const wanted = action.places.slice(0, state.slots.length);
      if (new Set(wanted).size !== wanted.length || wanted.some((p) => !Number.isInteger(p) || p < 0 || p >= n)) return state;
      // Slots nobody asked about take the places that are left, in order.
      const free = Array.from({ length: n }, (_, i) => i).filter((i) => !wanted.includes(i));
      const to = Array.from({ length: n }, (_, i) => wanted[i] ?? free.shift()!);
      const next = Array.from({ length: n }, (_, i) => slots[i] ?? state.slots[to.indexOf(i)]!);
      const move = (f: number) => (to[f - 1] ?? f - 1) + 1;
      return {
        ...withMovedSlots(state, move),
        slots: slotsOn(next, state.setup),
        flush: moveFlush(state.flush, to, next.map((s) => s.color)),
      };
    }
    case "syncSlots": {
      if (action.slots.length === 0) return state;
      // Fewer spools than the project uses: the slots past them stay, for the parts that print with them.
      const read = action.slots.slice(0, MAX_SLOTS);
      const marks = allSlices(state).flatMap(colorsOf);
      const needed = Math.max(...allPlates(state).map((objects, i) => slotCount(withSetupOf(state, i), objects, marks)));
      const slots = [...read, ...state.slots.slice(read.length, needed)];
      const changed = slots.length !== state.slots.length || slots.some((s, i) => s.filament !== state.slots[i]?.filament || s.nozzle !== state.slots[i]?.nozzle);
      return { ...state, slots, ...(changed ? staleAll(state) : {}) };
    }
    case "setFlush":
      return { ...state, flush: action.flush, ...staleAll(state) };
    case "pluginsChanged":
      return { ...state, ...staleAll(state) };
    case "setCost":
      return { ...state, cost: action.cost, slice: priced(state.slice, action.cost), plateSlices: state.plateSlices.map((sl) => priced(sl, action.cost)) };
    case "sliceStarted":
      return { ...state, slice: { status: "slicing", startedAt: action.at, ...carry(pausesOf(state.slice), colorsOf(state.slice)) } };
    case "sliceDone":
    case "sliceFailed":
    case "sliceCancelled": {
      const { at } = action;
      const mine = (sl: SliceState) => at === undefined || (sl.status === "slicing" && sl.startedAt === at);
      if (mine(state.slice)) {
        const view = action.type === "sliceDone" ? "preview" : action.type === "sliceFailed" ? "prepare" : state.view;
        return { ...state, slice: ended(state.slice, action), view };
      }
      // Its plate is not the open one; when the plate is gone (undo), so is the result.
      return { ...state, plateSlices: state.plateSlices.map((sl, i) => (i !== state.plate && mine(sl) ? ended(sl, action) : sl)) };
    }
    case "setPauses":
      return state.slice.status === "done" ? { ...state, slice: { ...state.slice, pauses: action.pauses } } : state;
    case "setColorChanges": {
      if (state.slice.status !== "done") return state;
      return { ...state, slice: { ...state.slice, stale: true, colors: action.colors } };
    }
    case "setView":
      return { ...state, view: action.view };
    case "setTool":
      return { ...state, tool: action.tool };
    case "placeMany": {
      const byId = new Map(action.places.map((p) => [p.id, p]));
      return {
        ...state,
        objects: state.objects.map((o) => {
          const p = byId.get(o.id);
          return p ? { ...o, placement: p.placement, footprint: p.footprint } : o;
        }),
        ...(action.values ? { overrides: { ...state.overrides, ...action.values }, ...staleSetup(state) } : { slice: stale(state) }),
      };
    }
    case "useRecipe": {
      const next = { ...withRecipe(state, action), ...staleSetup(state) };
      if (!action.result) return next;
      return { ...next, slice: ended({ status: "idle", ...carry(pausesOf(state.slice), colorsOf(state.slice)) }, { type: "sliceDone", result: action.result }), view: "preview" };
    }
    case "cutDone": {
      if (!state.objects.some((o) => o.id === action.id) || action.parts.length === 0) return state;
      const selection = action.parts.map((o) => o.id);
      const gone = new Set([action.id, ...(action.also ?? [])]);
      return {
        ...state,
        objects: [...state.objects.filter((o) => !gone.has(o.id)), ...action.parts],
        selection,
        selectedId: selection[0] ?? null,
        tool: "move",
        slice: stale(state),
      };
    }
    case "regrouped":
      return { ...state, objects: action.objects, selection: [action.id], selectedId: action.id, slice: stale(state) };
    case "addPlate":
      return openPlate(state, [...allPlates(state), []], [...allSlices(state), IDLE], [...allSetups(state), null], state.plates.length);
    case "renamePlate": {
      const name = cleanPlateName(action.name, action.index);
      if (!state.plates[action.index] || name === (state.plateNames[action.index] ?? "")) return state;
      return { ...state, plateNames: state.plates.map((_, i) => (i === action.index ? name : (state.plateNames[i] ?? ""))) };
    }
    case "selectPlate":
      if (action.index === state.plate || action.index < 0 || action.index >= state.plates.length) return state;
      return withSelected(openPlate(state, allPlates(state), allSlices(state), allSetups(state), action.index), action.part === undefined ? [] : [action.part]);
    case "removePlate": {
      const plates = allPlates(state);
      if (action.index < 0 || action.index >= plates.length) return state;
      if (plates.length === 1) return openPlate({ ...state, plateNames: [] }, [[]], [IDLE], [null], 0);
      const keep = (_: unknown, i: number) => i !== action.index;
      return openPlate(
        { ...state, plateNames: plates.map((_, i) => state.plateNames[i] ?? "").filter(keep) },
        plates.filter(keep),
        allSlices(state).filter(keep),
        allSetups(state).filter(keep),
        action.index < state.plate ? state.plate - 1 : Math.min(state.plate, plates.length - 2),
      );
    }
    case "moveToPlate": {
      const { ids, plate: to, from = state.plate, spots, open = false } = action;
      const fresh = to === state.plates.length;
      const before = allPlates(state);
      if (to < 0 || to > state.plates.length || (to === from && !spots)) return state;
      const moving = (before[from] ?? [])
        .filter((o) => ids.includes(o.id))
        .map((o) => (spots?.[o.id] ? { ...o, placement: { ...o.placement, ...spots[o.id] } } : o));
      if (moving.length === 0) return state;
      const moved = new Map(moving.map((o) => [o.id, o]));
      // plate === plates.length makes a new plate for them.
      const plates = [...before, ...(fresh ? [[]] : [])].map((p, i) => {
        if (to === from) return i === to ? p.map((o) => moved.get(o.id) ?? o) : p;
        return i === to ? joined(p, moving, state.setup) : i === from ? p.filter((o) => !moved.has(o.id)) : p;
      });
      const slices = [...allSlices(state), ...(fresh ? [IDLE] : [])].map((sl, i) => (i === to || i === from ? outdated(sl) : sl));
      // On a new plate they print as they did where they were.
      const setups = allSetups(state);
      if (fresh) setups.push(setups[from] ?? null);
      if (open) return withSelected(openPlate(state, plates, slices, setups, to), ids);
      const gone = from === state.plate ? { selectedId: null, selection: [] } : {};
      return { ...state, plates, plateSlices: slices, plateSetups: setups, objects: plates[state.plate]!, slice: slices[state.plate]!, ...gone };
    }
    case "plateSliceStarted": {
      if (action.plate === state.plate || action.plate < 0 || action.plate >= state.plates.length) return state;
      const start = (sl: SliceState): SliceState => ({ status: "slicing", startedAt: action.at, ...carry(pausesOf(sl), colorsOf(sl)) });
      return { ...state, plateSlices: state.plateSlices.map((sl, i) => (i === action.plate ? start(sl) : sl)) };
    }
    case "projectLoaded": {
      // Opening a project replaces the plates and the print settings (undo brings the old ones back).
      const plates = action.plates.length > 0 ? action.plates : [[]];
      const slices = plates.map((_, i): SliceState => ({ ...IDLE, ...carry(action.marks?.[i]?.pauses ?? [], action.marks?.[i]?.colors) }));
      const processOf = (name: string) => known(name, state.setup?.processes ?? []);
      const shared: PrintSetup = {
        process: processOf(action.process) ?? (state.setup ? sharedSetup(state).process : action.process || sharedSetup(state).process),
        overrides: keepSupportChoice(action.overrides),
        tuning: action.tuning ?? {},
      };
      const setups = plates.map((_, i): PrintSetup | null => {
        const own = action.marks?.[i]?.setup;
        return own ? { process: processOf(own.process) ?? (state.setup ? shared.process : own.process || shared.process), overrides: keepSupportChoice(own.overrides ?? {}), tuning: own.tuning ?? {} } : null;
      });
      return {
        ...state,
        plates,
        plate: 0,
        plateSlices: slices,
        objects: plates[0] ?? [],
        selectedId: null,
        selection: [],
        shared,
        plateSetups: setups,
        plateNames: plates.map((_, i) => cleanPlateName(String(action.marks?.[i]?.name ?? ""), i)),
        ...(setups[0] ?? shared),
        slots: slotsOn(projectSlots(action.slots, state.slots, plates), state.setup),
        flush: action.flush ?? DEFAULT_FLUSH,
        slice: slices[0]!,
        view: "prepare",
      };
    }
    case "platesImported": {
      const plates = action.plates.length > 0 ? action.plates : [[]];
      const plate = Math.min(Math.max(action.plate ?? 0, 0), plates.length - 1);
      const slices = allSlices(state);
      const plateSlices = plates.map((_, i) => outdated(slices[i] ?? IDLE));
      const objects = plates[plate]!;
      // Parts that spill over to new plates print as on the one they were for.
      const before = allSetups(state);
      const setups = plates.map((_, i) => before[Math.min(i, before.length - 1)] ?? null);
      return {
        ...state,
        plates,
        plate,
        plateSlices,
        ...enterPlate(state, setups, plate),
        objects,
        selectedId: objects.at(-1)?.id ?? null,
        selection: objects.map((o) => o.id),
        slice: plateSlices[plate]!,
        view: "prepare",
      };
    }
    case "modelRepaired": {
      // A new mesh has other triangles: its paint no longer fits.
      const patch = (o: PlateObject) =>
        o.id === action.id
          ? { ...o, ...action.model, footprint: action.footprint, paint: undefined, instanceOf: undefined }
          : o;
      const id = (old: number) => (old === action.id ? action.model.id : old);
      return {
        ...state,
        objects: state.objects.map(patch),
        plates: state.plates.map((p) => p.map(patch)),
        selection: state.selection.map(id),
        selectedId: state.selectedId === null ? null : id(state.selectedId),
        ...staleAll(state),
      };
    }
    case "undo":
    case "redo":
    case "restoreSession":
      return state;
  }
}

/** Preset values with the user's changes on top. */
export function effectiveValues(state: SlicerState): Record<string, SettingValue> {
  const preset = state.setup?.processes.find((p) => p.name === state.process);
  return { ...(preset?.values ?? {}), ...state.overrides };
}

/** Printed one at a time, the parts need the head to fit between them; `spare` leaves room for a brim. */
export function partGap(state: SlicerState, gap: number, spare = 2): number {
  if (effectiveValues(state).print_sequence !== "by object") return gap;
  return Math.max(gap, (state.setup?.machine.headRadius ?? 40) + spare);
}

/** Only the overrides that differ from the chosen preset. */
export function changedOverrides(state: SlicerState): Record<string, SettingValue> {
  const preset = state.setup?.processes.find((p) => p.name === state.process);
  return Object.fromEntries(Object.entries(state.overrides).filter(([id, v]) => preset?.values[id] !== v));
}

/** The project's slots, with enough of the current ones after them for every part's slot. */
function projectSlots(saved: AceSlot[], current: AceSlot[], plates: PlateObject[][]): AceSlot[] {
  if (saved.length === 0) return current;
  const need = Math.min(
    MAX_SLOTS,
    Math.max(saved.length, usedSlotCount(plates.flat())),
  );
  return Array.from({ length: need }, (_, i) => saved[i] ?? current[i] ?? { filament: saved[0]!.filament, color: SLOT_COLORS[i] ?? "#cccccc" });
}

/** The slot an attached volume prints with, when it has one of its own. Negative parts and support volumes print nothing. */
export const volumeSlot = (v: ObjectVolume): number | undefined => (v.kind === "part" || v.kind === "modifier" ? v.filament : undefined);

/** Slots the parts print with, painted colours and filament changes too, from 1. */
export function usedSlots(objects: PlateObject[], colors: ColorChange[] = []): number[] {
  const used = new Set(colors.map((c) => c.slot));
  for (const o of objects) {
    used.add(o.filament);
    for (const [, slot] of paintedColors(o.paint) ?? []) used.add(slot);
    for (const v of o.volumes ?? []) if (volumeSlot(v)) used.add(volumeSlot(v)!);
  }
  return [...used].sort((a, b) => a - b);
}

/** How many slots go to the slicer: every one up to the last used. */
export function usedSlotCount(objects: PlateObject[], colors: ColorChange[] = []): number {
  return Math.max(1, ...usedSlots(objects, colors));
}

/** Settings that name a filament slot, from 1; 0 or nothing leaves it to the part. */
const SUPPORT_SLOTS = ["support_filament", "support_interface_filament"];
const PART_SLOTS = ["wall_filament", "sparse_infill_filament", "solid_infill_filament"];
const SLOT_SETTINGS = [...SUPPORT_SLOTS, ...PART_SLOTS, "wipe_tower_filament"];

/**
 * The plates with every filament slot (from 1) that parts, paint, settings and
 * filament changes name moved to another. Settings that named slot `gone` go
 * back to the preset. The slots themselves are up to the caller.
 */
function withMovedSlots(state: SlicerState, move: (slot: number) => number, gone?: number): SlicerState {
  const settings = (v: Record<string, SettingValue>) => moveSettingSlots(v, move, gone);
  const fix = (o: PlateObject): PlateObject => {
    const paint = o.paint && (paintedColors(o.paint) ?? []).length > 0 ? moveSlots(o.paint, move) : o.paint;
    return {
      ...o,
      filament: move(o.filament),
      ...(paint ? { paint } : {}),
      ...(o.settings ? { settings: settings(o.settings) } : {}),
      ...(o.ranges ? { ranges: o.ranges.map((r) => ({ ...r, settings: settings(r.settings) })) } : {}),
      ...(o.volumes ? { volumes: o.volumes.map((v) => ({ ...v, settings: settings(v.settings), ...(v.filament ? { filament: move(v.filament) } : {}) })) } : {}),
    };
  };
  const colors = (sl: SliceState): SliceState => {
    const list = colorsOf(sl);
    return list.length === 0 ? sl : { ...sl, colors: list.map((c) => ({ ...c, slot: move(c.slot) })) };
  };
  const old = staleAll(state);
  return {
    ...state,
    objects: state.objects.map(fix),
    plates: state.plates.map((p) => p.map(fix)),
    ...mapSetups(state, (own) => ({ ...own, overrides: settings(own.overrides) })),
    slice: colors(old.slice),
    plateSlices: old.plateSlices.map(colors),
  };
}

/** Settings after slots moved: the ones that named slot `gone` go back to the preset. */
function moveSettingSlots(values: Record<string, SettingValue>, move: (slot: number) => number, gone?: number): Record<string, SettingValue> {
  if (!SLOT_SETTINGS.some((id) => Number(values[id]) >= (gone ?? 1))) return values;
  return Object.fromEntries(
    Object.entries(values).flatMap(([id, v]) => (!SLOT_SETTINGS.includes(id) || !(Number(v) > 0) ? [[id, v]] : Number(v) === gone ? [] : [[id, move(Number(v))]])),
  );
}

/** How many slots a plate needs: its parts' and the ones its settings name for supports, walls or infill. */
export function slotCount(state: SlicerState, objects: PlateObject[], colors: ColorChange[] = []): number {
  const named = (ids: string[], v: Record<string, SettingValue>) => ids.map((id) => Number(v[id])).filter((n) => n > 0);
  const own = objects.flatMap((o) => [o.settings ?? {}, ...(o.ranges ?? []).map((r) => r.settings), ...(o.volumes ?? []).map((v) => v.settings)]);
  const wanted = [...named(SUPPORT_SLOTS, effectiveValues(state)), ...own.flatMap((v) => named([...PART_SLOTS, ...SUPPORT_SLOTS], v))];
  return Math.min(state.slots.length, Math.max(usedSlotCount(objects, colors), ...wanted));
}

/** Adds a filament change at this height, or replaces the one there; `slot` null takes it away. */
export function setColorChange(colors: readonly ColorChange[], z: number, slot: number | null): ColorChange[] {
  const rest = colors.filter((c) => Math.abs(c.z - z) >= 0.005);
  return (slot === null ? rest : [...rest, { z: Math.round(z * 1000) / 1000, slot }]).sort((a, b) => a.z - b.z);
}

/** The strength level whose values all match, or null when the user mixed them. */
export function currentStrength(values: Record<string, SettingValue>, strengths: StrengthPreset[]): StrengthId | null {
  return strengths.find((s) => Object.entries(s.values).every(([id, v]) => values[id] === v))?.id ?? null;
}
