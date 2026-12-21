import type { CalibrationExtras } from "./calibration";
import type { ObjectPaint } from "./paint";
import { keepPauses } from "./pauses";
import { DEFAULT_FLUSH, dropSlot, type FlushSettings } from "./flush";
import type { Footprint, Placement } from "./geometry";
import type { AppError, CostInputs, ModelInfo, ModelOrigin, PrinterSetup, SettingValue, SliceResult, StrengthId, StrengthPreset } from "./types";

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
  /** A calibration print: what changes along its height. */
  calibration?: CalibrationExtras;
}

/** What an attached volume does, as Orca's part types. */
export type VolumeKind = "part" | "negative" | "modifier" | "supportBlocker" | "supportEnforcer";

export const VOLUME_KINDS: VolumeKind[] = ["part", "negative", "modifier", "supportBlocker", "supportEnforcer"];

export interface ObjectVolume extends ModelInfo {
  kind: VolumeKind;
  /** Its center from the part's center, in plate mm; it moves with the part. */
  offset: [number, number, number];
  /** Degrees around X, Y and Z. */
  rotation: [number, number, number];
  /** Scale along X, Y and Z, 1 = 100%. */
  scale: [number, number, number];
  /** A modifier's settings; empty for the other kinds. */
  settings: Record<string, SettingValue>;
}

export interface HeightRange {
  /** Bottom and top of the band, mm from the plate. */
  from: number;
  to: number;
  settings: Record<string, SettingValue>;
}

/** What `setObjectExtras` can change on a part. */
export type ObjectExtras = Partial<Pick<PlateObject, "settings" | "ranges" | "volumes" | "layerHeights" | "paint">>;

export interface AceSlot {
  /** Filament profile name. */
  filament: string;
  /** Color shown in the 3D view, as #rrggbb. */
  color: string;
}

/** From the layer at `z` mm on, everything prints with ACE slot `slot` (from 1): Orca's "change filament" on the layer slider. */
export interface ColorChange {
  z: number;
  slot: number;
}

export type SliceState =
  | { status: "idle" }
  | { status: "slicing"; startedAt: number; pauses?: number[]; colors?: ColorChange[] }
  | { status: "done"; result: SliceResult; stale: boolean; pauses?: number[]; colors?: ColorChange[] }
  | { status: "error"; error: AppError; pauses?: number[]; colors?: ColorChange[] };

export type Level = "simple" | "advanced";
export type View = "home" | "hub" | "prepare" | "preview" | "printer";
/** Tool active on the 3D plate, with Orca's shortcuts (M, R, S, F). */
export type Tool = "select" | "move" | "rotate" | "scale" | "layFace" | "cut" | "measure" | "paint";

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
  /** The part the transform panel shows: the last one picked. */
  selectedId: number | null;
  /** Every picked part (Shift or ⌘ click, ⌘A); holds selectedId when there is one. */
  selection: number[];
  process: string;
  overrides: Record<string, SettingValue>;
  level: Level;
  slots: AceSlot[];
  /** Purge between slots (Orca's "Flushing volumes"). */
  flush: FlushSettings;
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
  selectedId: number | null;
  selection: number[];
  process: string;
  overrides: Record<string, SettingValue>;
  slots: AceSlot[];
}

export interface History {
  past: Snapshot[];
  future: Snapshot[];
  /** Last change, so quick repeats (arrow keys on a field) become one undo step. */
  last: { key: string; at: number } | null;
}

/** Steps kept for undo. */
export const HISTORY_LIMIT = 100;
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

export function initialState(cost: CostInputs = DEFAULT_COST): SlicerState {
  return {
    setup: null,
    objects: [],
    plates: [[]],
    plate: 0,
    plateSlices: [{ status: "idle" }],
    selectedId: null,
    selection: [],
    process: "",
    overrides: {},
    level: "simple",
    slots: [],
    flush: DEFAULT_FLUSH,
    cost,
    slice: { status: "idle" },
    view: "home",
    tool: "move",
    history: { past: [], future: [], last: null },
  };
}

export type Action =
  | { type: "setupLoaded"; setup: PrinterSetup }
  | { type: "objectsAdded"; objects: PlateObject[] }
  | { type: "select"; id: number | null; additive?: boolean }
  | { type: "selectAll" }
  /** Box selection: replaces the selection, or adds to it when additive. */
  | { type: "selectMany"; ids: number[]; additive?: boolean }
  | { type: "removeMany"; ids: number[] }
  | { type: "place"; id: number; placement: Placement; footprint: Footprint }
  | { type: "setObjectFilament"; id: number; filament: number }
  | { type: "setPrintable"; id: number; printable: boolean }
  /** A part's own settings, height ranges or attached volumes. */
  | { type: "setObjectExtras"; id: number; extras: ObjectExtras }
  | { type: "remove"; id: number }
  | { type: "setProcess"; process: string }
  | { type: "setOverride"; id: string; value: SettingValue }
  | { type: "setOverrides"; values: Record<string, SettingValue> }
  | { type: "clearOverride"; id: string }
  | { type: "setLevel"; level: Level }
  | { type: "setSlot"; slot: number; patch: Partial<AceSlot> }
  /** A new slot at the end; `copy` (from 0) starts it as that slot. */
  | { type: "addSlot"; copy?: number }
  /** Takes a slot (from 0) away; its parts move to slot 1. */
  | { type: "removeSlot"; slot: number }
  /** Slots read from the printer's ACE. */
  | { type: "syncSlots"; slots: AceSlot[] }
  | { type: "setFlush"; flush: FlushSettings }
  | { type: "setCost"; cost: CostInputs }
  | { type: "sliceStarted"; at: number }
  | { type: "sliceDone"; result: SliceResult }
  | { type: "sliceFailed"; error: AppError }
  | { type: "sliceCancelled" }
  | { type: "setView"; view: View }
  | { type: "setPauses"; pauses: number[] }
  /** Filament changes on the open plate's preview; the slice goes out of date until it is sliced again. */
  | { type: "setColorChanges"; colors: ColorChange[] }
  | { type: "setTool"; tool: Tool }
  | {
      type: "placeMany";
      places: { id: number; placement: Placement; footprint: Footprint }[];
    }
  /** A part cut in two: its pieces take its place (one undo step). */
  /** Puts `parts` where `id` (and the `also` parts) were: cut, split, boolean. */
  | { type: "cutDone"; id: number; parts: PlateObject[]; also?: number[] }
  | { type: "addPlate" }
  | { type: "selectPlate"; index: number }
  /** Removes the plate and its parts; the last plate is emptied instead. */
  | { type: "removePlate"; index: number }
  /** `plate` equal to the plate count puts them on a new plate. */
  | { type: "moveToPlate"; ids: number[]; plate: number }
  /** Slicing a plate that is not open ("Fatiar todas"); the open one uses sliceStarted/sliceDone. */
  | { type: "plateSliceStarted"; plate: number; at: number }
  | { type: "plateSliced"; plate: number; result: SliceResult }
  | { type: "plateSliceFailed"; plate: number; error: AppError }
  | { type: "projectLoaded"; plates: PlateObject[][]; process: string; overrides: Record<string, SettingValue>; slots: AceSlot[]; flush?: FlushSettings }
  | { type: "platesImported"; plates: PlateObject[][] }
  | { type: "modelRepaired"; id: number; model: ModelInfo; footprint: Footprint }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "restoreSession"; session: SlicerState };

/** Anything that changes what would be printed makes the last slice out of date. */
/** Pauses set on a plate's preview; they carry over when it is sliced again. */
export function pausesOf(slice: SliceState): number[] {
  return slice.status === "idle" ? [] : (slice.pauses ?? []);
}

/** Filament changes set on a plate's preview; they carry over when it is sliced again. */
export function colorsOf(slice: SliceState): ColorChange[] {
  return slice.status === "idle" ? [] : (slice.colors ?? []);
}

/** The pauses and color change fields, left out when there are none. */
function carry(pauses: number[], colors: ColorChange[] = []): { pauses?: number[]; colors?: ColorChange[] } {
  return { ...(pauses.length > 0 ? { pauses } : {}), ...(colors.length > 0 ? { colors } : {}) };
}

function stale(state: SlicerState): SliceState {
  return state.slice.status === "done" ? { ...state.slice, stale: true } : state.slice;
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

/** Opens plate `index`, keeping the parts and the slice of the one being left. */
function openPlate(state: SlicerState, plates: PlateObject[][], slices: SliceState[], index: number): SlicerState {
  const plate = Math.min(Math.max(index, 0), plates.length - 1);
  return {
    ...state,
    plates,
    plate,
    plateSlices: slices,
    objects: plates[plate] ?? [],
    selectedId: null,
    selection: [],
    slice: slices[plate] ?? IDLE,
    view: state.view === "home" ? "home" : state.view === "preview" && slices[plate]?.status === "done" ? "preview" : "prepare",
  };
}

function snapshot(s: SlicerState): Snapshot {
  return {
    objects: s.objects,
    plates: s.plates,
    plate: s.plate,
    selectedId: s.selectedId,
    selection: s.selection,
    process: s.process,
    overrides: s.overrides,
    slots: s.slots,
  };
}

function restore(state: SlicerState, snap: Snapshot): SlicerState {
  const ids = new Set(snap.objects.map((o) => o.id));
  const selectedId = snap.selectedId !== null && ids.has(snap.selectedId) ? snap.selectedId : null;
  // Same plates: every slice is just out of date. Plates added or removed: start the slices over.
  const samePlates = snap.plates.length === state.plates.length && snap.plate === state.plate;
  const old = (sl: SliceState): SliceState => (sl.status === "done" ? { ...sl, stale: true } : sl);
  return {
    ...state,
    ...snap,
    selectedId,
    selection: snap.selection.filter((id) => ids.has(id)),
    slice: samePlates ? stale(state) : IDLE,
    plateSlices: samePlates ? state.plateSlices.map(old) : snap.plates.map(() => IDLE),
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
    case "removePlate":
    case "moveToPlate":
    case "setProcess":
    case "setOverrides":
      // Quick repeats merge, so clearing the plate is one undo step.
      return `${action.type}:once`;
    case "place":
      return `place:${action.id}`;
    case "setObjectFilament":
      return `filament:${action.id}`;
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

export function reducer(state: SlicerState, action: Action): SlicerState {
  if (action.type === "restoreSession") {
    return { ...action.session, setup: state.setup, cost: state.cost };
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
    next.process !== state.process ||
    next.overrides !== state.overrides ||
    next.slots !== state.slots;
  if (!changed) return next;
  const now = Date.now();
  const merge = state.history.last !== null && state.history.last.key === key && now - state.history.last.at < MERGE_MS;
  const past = merge ? state.history.past : [...state.history.past, snapshot(state)].slice(-HISTORY_LIMIT);
  return { ...next, history: { past, future: [], last: { key, at: now } } };
}

function apply(state: SlicerState, action: Action): SlicerState {
  switch (action.type) {
    case "setupLoaded": {
      const { setup } = action;
      // A filament or preset the user deleted, or one the new printer lacks, falls back to the default.
      const known = (name: string | undefined, list: { name: string }[]) => (name && list.some((x) => x.name === name) ? name : undefined);
      const slots = Array.from({ length: Math.min(MAX_SLOTS, Math.max(ACE_SLOTS, state.slots.length)) }, (_, i) => ({
        filament: known(state.slots[i]?.filament, setup.filaments) ?? setup.defaultFilament,
        color: state.slots[i]?.color ?? SLOT_COLORS[i] ?? "#cccccc",
      }));
      return {
        ...state,
        setup,
        process: known(state.process, setup.processes) ?? setup.defaultProcess,
        slots,
      };
    }
    case "objectsAdded":
      return {
        ...state,
        objects: [...state.objects, ...action.objects],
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
        objects: state.objects.map((o) => (o.id === action.id ? { ...o, printable: action.printable } : o)),
        slice: stale(state),
      };
    case "setObjectExtras":
      return {
        ...state,
        objects: state.objects.map((o) => (o.id === action.id ? { ...o, ...action.extras } : o)),
        slice: stale(state),
      };
    case "setObjectFilament":
      return {
        ...state,
        objects: state.objects.map((o) => (o.id === action.id ? { ...o, filament: action.filament } : o)),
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
    case "setProcess":
      // A new quality preset keeps the user's own changes.
      return { ...state, process: action.process, slice: stale(state) };
    case "setOverride":
      return {
        ...state,
        overrides: { ...state.overrides, [action.id]: action.value },
        slice: stale(state),
      };
    case "setOverrides":
      return {
        ...state,
        overrides: { ...state.overrides, ...action.values },
        slice: stale(state),
      };
    case "clearOverride": {
      const overrides = { ...state.overrides };
      delete overrides[action.id];
      return { ...state, overrides, slice: stale(state) };
    }
    case "setLevel":
      return { ...state, level: action.level };
    case "setSlot":
      return {
        ...state,
        slots: state.slots.map((s, i) => (i === action.slot ? { ...s, ...action.patch } : s)),
        slice: action.patch.filament ? stale(state) : state.slice,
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
      const fix = (o: PlateObject): PlateObject => {
        const paint = o.paint && o.paint.colors.length > 0 ? { ...o.paint, colors: o.paint.colors.map(([t, c]) => [t, move(c)] as [number, number]) } : o.paint;
        return o.filament === move(o.filament) && paint === o.paint ? o : { ...o, filament: move(o.filament), ...(paint ? { paint } : {}) };
      };
      return {
        ...state,
        slots: state.slots.filter((_, i) => i !== action.slot),
        objects: state.objects.map(fix),
        plates: state.plates.map((p) => p.map(fix)),
        flush: dropSlot(state.flush, action.slot),
        slice: stale(state),
      };
    }
    case "syncSlots": {
      if (action.slots.length === 0) return state;
      const slots = action.slots.slice(0, MAX_SLOTS);
      const changed = slots.length !== state.slots.length || slots.some((s, i) => s.filament !== state.slots[i]?.filament);
      return { ...state, slots, slice: changed ? stale(state) : state.slice };
    }
    case "setFlush":
      return { ...state, flush: action.flush, slice: stale(state) };
    case "setCost":
      return { ...state, cost: action.cost };
    case "sliceStarted":
      return { ...state, slice: { status: "slicing", startedAt: action.at, ...carry(pausesOf(state.slice), colorsOf(state.slice)) } };
    case "sliceDone":
      return {
        ...state,
        slice: {
          status: "done",
          result: action.result,
          stale: false,
          ...carry(keepPauses(pausesOf(state.slice), action.result.summary?.maxZ ?? Infinity), colorsOf(state.slice)),
        },
        view: "preview",
      };
    case "sliceFailed":
      return {
        ...state,
        slice: { status: "error", error: action.error, ...carry(pausesOf(state.slice), colorsOf(state.slice)) },
        view: "prepare",
      };
    case "sliceCancelled":
      return { ...state, slice: { status: "idle" } };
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
        slice: stale(state),
      };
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
    case "addPlate":
      return openPlate(state, [...allPlates(state), []], [...allSlices(state), IDLE], state.plates.length);
    case "selectPlate":
      if (action.index === state.plate || action.index < 0 || action.index >= state.plates.length) return state;
      return openPlate(state, allPlates(state), allSlices(state), action.index);
    case "removePlate": {
      const plates = allPlates(state);
      if (action.index < 0 || action.index >= plates.length) return state;
      if (plates.length === 1) return openPlate(state, [[]], [IDLE], 0);
      const keep = (_: unknown, i: number) => i !== action.index;
      return openPlate(
        state,
        plates.filter(keep),
        allSlices(state).filter(keep),
        action.index < state.plate ? state.plate - 1 : Math.min(state.plate, plates.length - 2),
      );
    }
    case "moveToPlate": {
      const ids = new Set(action.ids);
      const moving = state.objects.filter((o) => ids.has(o.id));
      if (moving.length === 0 || action.plate === state.plate || action.plate < 0 || action.plate > state.plates.length) return state;
      const objects = state.objects.filter((o) => !ids.has(o.id));
      // plate === plates.length makes a new plate for them.
      const plates = [...allPlates(state), ...(action.plate === state.plates.length ? [[]] : [])].map((p, i) =>
        i === action.plate ? [...p, ...moving] : i === state.plate ? objects : p,
      );
      const plateSlices = [...state.plateSlices, ...(action.plate === state.plates.length ? [IDLE] : [])].map((sl, i) =>
        i === action.plate && sl.status === "done" ? { ...sl, stale: true } : sl,
      );
      return { ...state, plates, plateSlices, objects, selectedId: null, selection: [], slice: stale(state) };
    }
    case "plateSliceStarted":
    case "plateSliced":
    case "plateSliceFailed": {
      if (action.plate === state.plate || action.plate < 0 || action.plate >= state.plates.length) return state;
      const pauses = pausesOf(state.plateSlices[action.plate] ?? IDLE);
      const colors = colorsOf(state.plateSlices[action.plate] ?? IDLE);
      const next: SliceState =
        action.type === "plateSliceStarted"
          ? { status: "slicing", startedAt: action.at, ...carry(pauses, colors) }
          : action.type === "plateSliced"
            ? { status: "done", result: action.result, stale: false, ...carry(keepPauses(pauses, action.result.summary?.maxZ ?? Infinity), colors) }
            : { status: "error", error: action.error, ...carry(pauses, colors) };
      return { ...state, plateSlices: state.plateSlices.map((sl, i) => (i === action.plate ? next : sl)) };
    }
    case "projectLoaded": {
      // Opening a project replaces the plates and the print settings (undo brings the old ones back).
      const plates = action.plates.length > 0 ? action.plates : [[]];
      return {
        ...state,
        plates,
        plate: 0,
        plateSlices: plates.map(() => IDLE),
        objects: plates[0] ?? [],
        selectedId: null,
        selection: [],
        process: action.process || state.process,
        overrides: action.overrides,
        slots: projectSlots(action.slots, state.slots, plates),
        flush: action.flush ?? DEFAULT_FLUSH,
        slice: { status: "idle" },
        view: "prepare",
      };
    }
    case "platesImported": {
      const plates = action.plates.length > 0 ? action.plates : [[]];
      return {
        ...state,
        plates,
        plate: 0,
        plateSlices: plates.map((_, i) => state.plateSlices[i] ?? IDLE).map((sl) => (sl.status === "done" ? { ...sl, stale: true } : sl)),
        objects: plates[0] ?? [],
        selectedId: plates[0]?.at(-1)?.id ?? null,
        selection: plates[0]?.map((o) => o.id) ?? [],
        slice: stale(state),
        view: "prepare",
      };
    }
    case "modelRepaired": {
      // A new mesh has other triangles: its paint no longer fits.
      const patch = (o: PlateObject) =>
        o.id === action.id
          ? { ...o, name: action.model.name, source: action.model.source, report: action.model.report, footprint: action.footprint, paint: undefined }
          : o;
      return {
        ...state,
        objects: state.objects.map(patch),
        plates: state.plates.map((p) => p.map(patch)),
        slice: stale(state),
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
    plates.flat().reduce((max, o) => Math.max(max, o.filament), saved.length),
  );
  return Array.from({ length: need }, (_, i) => saved[i] ?? current[i] ?? { filament: saved[0]!.filament, color: SLOT_COLORS[i] ?? "#cccccc" });
}

/** Slots used by objects on the plate, so the slicer only gets those filaments. */
export function usedSlotCount(objects: PlateObject[], colors: ColorChange[] = []): number {
  return colors.reduce(
    (max, c) => Math.max(max, c.slot),
    objects.reduce((max, o) => Math.max(max, o.filament), 1),
  );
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
