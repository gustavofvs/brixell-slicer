import { open, save } from "@tauri-apps/plugin-dialog";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { forgetFile, loadRecent, recordRecentSlice, rememberFiles, type RecentFile } from "../../lib/recent";
import { toast } from "sonner";
import { t } from "@/i18n";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@/components/ui/confirm";
import { inDesktopApp } from "../../lib/tauri";
import { hasUnsavedChanges, projectSnapshot, type ProjectSnapshot } from "./unsaved";
import { askColorSlots } from "./colorSlots";
import { api, asAppError } from "./api";
import { backToPlate, type CutOptions } from "./cut/plane";
import {
  arrangeAcrossPlates,
  arrangeSmart,
  bestTurns,
  bestBaseNormal,
  findFreeSpot,
  fitScale,
  footprint,
  layOnFace,
  stretchedNormal,
  orientMatrix,
  packMaxCopies,
  partsOnPlate,
  placementMatrix,
  boxOf,
  rotateFootprint90,
  type Footprint,
  scaleToFit,
  attachTo,
  volumeMatrix,
  type Placement,
  bedOf,
} from "./geometry";
import { expectHanded } from "../printer/bambu/handed";
import { jobName } from "../printer/mapping";
import { meshCache } from "./meshCache";
import { calibrationItems, type CalibrationKind, type Sweep } from "./calibration";
import { brixPaint } from "./brixPaint";
import { projectTotals } from "./plateTotals";
import { broughtBy, planOneColor, planSlots } from "./openedDetails";
import { carryPaint } from "./painting/carry";
import { wholeMesh as fullMesh } from "./painting/usePainting";
import { carryVolumes, isSolid, reaches, wholeFootprint, wholeMesh } from "./volumes";
import { EMPTY_PAINT, isEmptyPaint, paintedColors, type ObjectPaint } from "./paint";
import type { OneByOnePlan } from "./swaps";
import {
  activeTabModelIds,
  allLiveModelIds,
  blankProjectState,
  deriveTabTitle,
  summarizeProjectTabs,
  type ProjectTabRecord,
  type ProjectTabSummary,
} from "./projectTabs";
import { fetchDisplayMesh, missingProfiles, projectAction, projectPlates, slicedNumbers } from "./projectPlates";
import { sliceObjects } from "./sliceObjects";
import type { PieceColors } from "../maker/maker";
import { askAboutNewParts, letBrixChoose } from "./guide/ask";
import { adviceValues } from "./advice";
import { ownAngle, planGuide, type GuidePlan } from "./guide/plan";
import type { Answers, Recipe } from "./guide/recipe";
import { allPrints, noteChoice, notePrint } from "../learn/prints";
import { helps } from "../../lib/helpPrefs";
import { pluginHost } from "../plugins/runtime/host";
import { photographPlate } from "./platePicture";
import { planPerfectPlate, type PreparePerfectReport } from "./preparePerfect";
import { endShow } from "./sliceShow";
import { preparePreview } from "./usePreview";
import { askSupportNeed, knownFalls, overAir, standing } from "./supportNeed";
import {
  allPlates,
  allSlices,
  severalFilaments,
  pausesOf,
  colorsOf,
  plateMarks,
  DEFAULT_COST,
  startingCost,
  effectiveValues,
  initialState,
  keepsUpright,
  partGap,
  reducer,
  usedSlots,
  volumeSlot,
  sharedSetup,
  withRecipe,
  withSetupOf,
  type Action,
  type ObjectVolume,
  idsInHistory,
  type PlateObject,
  type SlicerState,
  type VolumeKind,
} from "./state";
import type {
  AppError,
  BoolOp,
  CostInputs,
  TextOptions,
  MachineInfo,
  MakerOptions,
  ModelInfo,
  ModelOrigin,
  OpenResult,
  PrimitiveKind,
  PrinterSetup,
  ProjectFile,
  RepairReport,
  SettingValue,
  SliceResult,
} from "./types";
import { Mat4, type Vec3Like } from "./math3d";

const COST_KEY = "brixell.cost";
/** Width in mm of the ready-made shapes that are not 20. Brix comes out 50 mm tall. */
const SHAPE_SIZE: Partial<Record<PrimitiveKind, number>> = { brix: 62.8, brixColors: 62.8 };
const PRINTER_KEY = "brixell.printer";
const LEVEL_KEY = "brixell.level";
const MANUAL_SWAP_KEY = "brixell.manualSwap";
/** Setting that prints layer by layer or part by part. */
const SEQUENCE = "print_sequence";
function loadCost(): CostInputs {
  try {
    const raw = localStorage.getItem(COST_KEY);
    return raw ? { ...DEFAULT_COST, ...(JSON.parse(raw) as Partial<CostInputs>) } : startingCost();
  } catch {
    return startingCost();
  }
}


/** Where a part sits on the plate, as the Rust side takes it. */
const placedMatrix = (o: PlateObject) => placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint).toArray();

const MODEL_FILTER = [{ name: "STL, 3MF, OBJ, AMF, SVG, STEP", extensions: ["stl", "3mf", "obj", "amf", "svg", "step", "stp", "STL", "3MF", "OBJ", "AMF", "SVG", "STEP", "STP"] }];

export interface CatalogImportItem {
  path: string;
  origin?: ModelOrigin;
  rotation?: [number, number, number];
  scale?: number;
}

export interface CatalogImportOptions {
  arrange: boolean;
  multiPlate: boolean;
  autoFit: boolean;
  autoOrient: boolean;
  repair: boolean;
  /** Skip the project-tab picker when the caller already ran `pickImportTarget`. */
  targetResolved?: boolean;
}

export interface Actions {
  openFiles: (paths?: string[], options?: { fromSite?: boolean }) => Promise<void>;
  /** Fetches a file a site offered and opens it as a project not saved yet. */
  openLink: (url: string) => Promise<void>;
  addPrimitive: (kind: PrimitiveKind) => Promise<void>;
  /** Attaches a shape (or the first part of a file) to a part, at its center. */
  addVolume: (id: number, kind: VolumeKind, shape: PrimitiveKind | "file") => Promise<ObjectVolume | null>;
  place: (id: number, placement: Placement) => void;
  layOnFace: (id: number, localNormal: Vec3Like) => void;
  /** Packs the parts on the plate, `gap` mm apart. */
  arrangeAll: (gap?: number) => void;
  duplicate: (id: number) => Promise<void>;
  remove: (id: number) => void;
  clearPlate: () => void;
  /** Cuts a part with a plane (maybe tilted) and connectors. */
  /** Cuts a part; `together` keeps the halves as parts of one object. */
  cut: (id: number, options: CutOptions, together?: boolean) => Promise<void>;
  /** Orca's boolean tool: the first part joined with each of the others in turn, all becoming one. */
  boolean: (ids: number[], op: BoolOp) => Promise<void>;
  /** Melts the part's added parts in and carves its negative parts out, for good. */
  applyVolumes: (id: number) => Promise<void>;
  /** Orca's "split to parts": loose pieces stay one object, the others attached as parts. Returns how many pieces. */
  splitToParts: (id: number) => Promise<number>;
  /** Puts a calibration test on a plate of its own, in the filament of `slot`. False when nothing was added. */
  addCalibration: (kind: CalibrationKind, sweep: Sweep, slot: number, run: string) => Promise<boolean>;
  /** 3D text as a new part, or attached to a part (embossed as a part, engraved as a negative). */
  addText: (options: TextOptions, attach?: { id: number; kind: VolumeKind }) => Promise<void>;
  /**
   * Personalized pieces, in two colours or one, on plates of a project of their own.
   * `choose` lets Brix pick how to print them. False when the project in use couldn't be left.
   */
  addPieces: (pieces: MakerOptions[], colors: PieceColors, choose: boolean) => Promise<boolean>;
  /** Splits a part into its loose pieces, each where it was. Returns how many. */
  split: (id: number) => Promise<number>;
  /** Scales a part up (or down) to the biggest size the printer takes, centred on the bed. */
  fitToBed: (id: number) => void;
  /** Fills the free space on the plate with copies of a part. Returns how many were added. */
  fillPlate: (id: number) => Promise<number>;
  /** Multiplies the part's size, for files drawn in inches (25.4) or metres (1000). */
  convertUnits: (id: number, factor: number) => void;
  /** Empty plate and no file: the next save asks where. Asks first when there are unsaved changes. */
  newProject: () => Promise<void>;
  /**
   * Before something replaces the project: when it has unsaved changes, asks
   * to save them. True to go on (saved or the user chose not to), false to stop.
   */
  confirmDiscard: () => Promise<boolean>;
  slice: () => Promise<void>;
  /**
   * Prints whole parts one after the other, which takes a swap per color instead of one per layer,
   * after moving them to `places` so the head clears them. False (and all back as it was) when the engine refuses.
   */
  printOneByOne: (places: OneByOnePlan["places"]) => Promise<boolean>;
  /** The person swaps the spools (no ACE or AMS); remembered by the app. */
  setManualSwap: (on: boolean) => void;
  /** Slices every plate with parts, one after the other. */
  /** Slices the plates that are not up to date, one after the other. Null when it did not run to the end. */
  sliceAll: () => Promise<{ done: number; total: number } | null>;
  /** Saves the G-code of every sliced plate in a folder the user picks. */
  saveAllGcode: () => Promise<boolean>;
  cancelSlice: () => void;
  saveGcode: () => Promise<boolean>;
  /** Hands the sliced plate to Bambu Connect, which sends it to the printer. */
  openInBambuConnect: () => Promise<void>;
  setCost: (cost: CostInputs) => void;
  choosePrinter: (name: string) => Promise<void>;
  /** Reloads printers, filaments and presets after the user saved or deleted a profile. */
  profilesChanged: (printer?: string, edited?: string) => Promise<void>;
  forgetRecent: (path: string) => void;
  undo: () => void;
  redo: () => void;
  /** Copies every selected part, or the given ones, onto the plate. */
  duplicateMany: (which?: number[] | PlateObject[]) => Promise<void>;
  /** Takes away one copy of the selected part (the "−" of instances). */
  removeInstance: () => void;
  removeSelected: () => void;
  /** Saves the plate and settings as a .3mf project; asks where when `as` or never saved. */
  saveProject: (as?: boolean) => Promise<boolean>;
  /** Exports the parts where they sit, as one STL or a plain 3MF. */
  exportPlate: (ids?: number[]) => Promise<boolean>;
  /** Turns each selected part (or all parts when nothing is selected) to minimize overhangs and maximize bed contact. Returns how many changed. */
  autoOrient: (ids?: number[]) => number;
  /** Prompts the user to pick which open project tab (or a new tab) receives imported model(s). Returns false if cancelled. */
  pickImportTarget: (itemCount: number, itemLabel?: string) => Promise<boolean>;
  /** Imports local cached files from the 3D Model Hub onto one or multiple plates. Returns true when models were imported. */
  importCatalogFiles: (items: CatalogImportItem[], options: CatalogImportOptions) => Promise<boolean>;
  /** Scales an object on the plate uniformly so it fits the active printer volume. */
  scaleObjectToFit: (id: number) => void;
  /** Repairs a loaded model's mesh deterministically in Rust. */
  repairModel: (id: number) => Promise<RepairReport | null>;
  /** Keeps `share` of the part's triangles; resolves to the triangle count before and after. */
  simplifyModel: (id: number, share: number) => Promise<[number, number] | null>;
  /** Reads the part's file again, keeping its place. */
  reloadModel: (id: number) => Promise<void>;
  /** Asks for another file and puts its shape in the part's place; false when cancelled. */
  replaceModel: (id: number) => Promise<boolean>;
  /** Applies suggested profile overrides with a 1-click undo toast. */
  applySuggestedProfile: (values: Record<string, SettingValue>, label?: string) => void;
  /** Repairs broken meshes, orients all parts, packs them smartly, and auto-tunes supports & brim. */
  preparePerfect: () => Promise<PreparePerfectReport | null>;
  /** Looks at the parts on the plate and works out up to three ways to print them. */
  guidePlan: (answers: Answers) => Promise<GuidePlan | null>;
  /** Slices the plate as one of those ways would leave it, without touching the plate. */
  guideSlice: (plan: GuidePlan, recipe: Recipe) => Promise<SliceResult>;
  /** Puts one of them on the plate (one undo step) and shows its layers. */
  guideChoose: (plan: GuidePlan, recipe: Recipe, result: SliceResult) => void;
  /** Opens a new independent Fusion-style project tab. */
  newProjectTab: () => void;
  /** Switches immediately to another open project tab. */
  switchProjectTab: (tabId: string) => void;
  /** Closes a project tab (asking to save when it has unsaved changes). */
  closeProjectTab: (tabId: string) => Promise<void>;
}

export interface LoadingModelState {
  label: string;
  detail?: string;
}

function fileBasename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

interface ContextValue {
  state: SlicerState;
  dispatch: (action: Action) => void;
  actions: Actions;
  /** The project has parts that the last save (or open) doesn't have as they are now. */
  unsaved: boolean;
  /** The project's file, when it was saved or opened from one. */
  projectPath: string | null;
  /** Summaries of all open Fusion-style project tabs. */
  projectTabs: ProjectTabSummary[];
  /** Currently active project tab ID. */
  activeProjectTabId: string;
  printers: MachineInfo[];
  recent: RecentFile[];
  loadingModel: LoadingModelState | null;
  setupError: AppError | null;
  openErrors: { path: string; error: AppError }[];
  dismissOpenErrors: () => void;
}

const SlicerContext = createContext<ContextValue | null>(null);

export function useSlicer(): ContextValue {
  const ctx = use(SlicerContext);
  if (!ctx) throw new Error("useSlicer must be used inside <SlicerProvider>");
  return ctx;
}

interface ProviderProps {
  children: ReactNode;
  /** Only for tests and previews; the app loads it from Rust. */
  setup?: PrinterSetup;
  /** Start on another screen than home (tests). */
  initialView?: SlicerState["view"];
}

/** Turns about Z that pack a part tighter, when its mesh is at hand (none for parts kept upright). */
function turnsOf(o: PlateObject) {
  const mesh = wholeMesh(o, meshCache.getAny);
  return mesh && !keepsUpright(o) ? bestTurns(mesh.positions, o.report, o.placement) : [];
}

/** Attached and negative parts as one joining step takes them. */
function solidItems(o: PlateObject, solid: ObjectVolume[]) {
  return solid.map((v) => ({ id: v.id, matrix: volumeMatrix(o, v).toArray(), op: v.kind === "part" ? ("union" as const) : ("subtract" as const) }));
}

/** Modifiers and support volumes of a part, for the model that takes its place on the plate (only those that reach it). */
function rebased(o: PlateObject, model: ModelInfo): { volumes?: ObjectVolume[] } {
  const kept = carryVolumes(o, (o.volumes ?? []).filter((v) => !isSolid(v)), model).filter((v) => reaches(v, model));
  return kept.length > 0 ? { volumes: kept } : {};
}

/** Bambu Lab printers take the G-code inside a package; the others take it as it is. */
const printExtension = (s: SlicerState) => (s.setup?.machine.gcode3mf ? "gcode.3mf" : "gcode");

/** The paint of `from`, and the filaments of their attached parts as paint, on what was made out of them; `back` puts a new part where it was on the plate, when it was turned. */
async function paintLeft(from: PlateObject[], models: ModelInfo[], back: (i: number) => number[] | undefined = () => undefined): Promise<(ObjectPaint | undefined)[]> {
  const sources = [];
  for (const o of from) {
    if (o.paint && !isEmptyPaint(o.paint)) sources.push({ mesh: await fullMesh(o.id), matrix: placedMatrix(o), paint: o.paint });
    for (const v of o.volumes ?? []) {
      const slot = v.kind === "part" ? volumeSlot(v) : undefined;
      if (!slot) continue;
      const mesh = await fullMesh(v.id);
      const colors = Array.from({ length: mesh.indices.length / 3 }, (_, t): [number, number] => [t, slot]);
      sources.push({ mesh, matrix: volumeMatrix(o, v).toArray(), paint: { ...EMPTY_PAINT, colors } });
    }
  }
  if (sources.length === 0) return [];
  const to = [];
  for (const [i, m] of models.entries()) to.push({ mesh: await fullMesh(m.id), matrix: back(i) });
  return carryPaint(sources, to);
}

const withPaint = (paint: ObjectPaint | undefined) => (paint ? { paint } : {});

export function SlicerProvider({ children, setup, initialView }: ProviderProps) {
  const [state, setState] = useState(() => {
    let start: SlicerState = { ...initialState(loadCost()), manualSwap: localStorage.getItem(MANUAL_SWAP_KEY) === "1" };
    if (localStorage.getItem(LEVEL_KEY) === "advanced") start = { ...start, level: "advanced" };
    if (setup) start = reducer(start, { type: "setupLoaded", setup });
    return initialView ? { ...start, view: initialView } : start;
  });
  // The state right after the last action. Async work reads it between two
  // steps, when React may not have rendered yet: reading the rendered state
  // there would put two copies on the same spot, or lose a repair.
  const stateRef = useRef(state);
  const dispatch = useCallback((action: Action) => {
    let next = action;
    if (action.type === "setObjectExtras" && "volumes" in action.extras) {
      // Attached parts count in what rests on the bed and in the room the part takes.
      const object = stateRef.current.objects.find((o) => o.id === action.id);
      next = { ...action, footprint: object && wholeFootprint({ ...object, ...action.extras }, object.placement, meshCache.getAny) };
    }
    stateRef.current = reducer(stateRef.current, next);
    setState(stateRef.current);
  }, []);
  useEffect(() => {
    if (state.level === "advanced") localStorage.setItem(LEVEL_KEY, "advanced");
    else localStorage.removeItem(LEVEL_KEY);
  }, [state.level]);
  const [setupError, setSetupError] = useState<AppError | null>(null);
  const [openErrors, setOpenErrors] = useState<ContextValue["openErrors"]>([]);
  const [loadingModel, setLoadingModel] = useState<LoadingModelState | null>(null);
  const loadingCountRef = useRef(0);
  const [printers, setPrinters] = useState<MachineInfo[]>(setup ? [setup.machine] : []);
  const [recent, setRecent] = useState(loadRecent);

  const withModelLoading = useCallback(async <T,>(info: LoadingModelState, work: () => Promise<T>): Promise<T> => {
    loadingCountRef.current += 1;
    setLoadingModel(info);
    try {
      return await work();
    } finally {
      loadingCountRef.current = Math.max(0, loadingCountRef.current - 1);
      if (loadingCountRef.current === 0) setLoadingModel(null);
    }
  }, []);
  useEffect(() => {
    if (!inDesktopApp()) return;
    const saved = localStorage.getItem(PRINTER_KEY) ?? undefined;
    api
      .printerSetup(saved)
      .catch(() => api.printerSetup())
      .then((s) => dispatch({ type: "setupLoaded", setup: s }))
      .catch((err) => setSetupError(asAppError(err)));
    api
      .listPrinters()
      .then(setPrinters)
      .catch(() => setPrinters([]));
  }, [dispatch]);

  const addModels = useCallback(async (models: ModelInfo[], brought: (model: ModelInfo) => ReturnType<typeof broughtBy> = () => ({ filament: 1 })) => {
    const setup = stateRef.current.setup;
    if (!setup) return;
    const taken = stateRef.current.objects.map(boxOf);
    const added: PlateObject[] = [];
    for (let idx = 0; idx < models.length; idx++) {
      const model = models[idx]!;
      const mesh = await fetchDisplayMesh(model);
      const base: Placement = { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 };
      const own = brought(model);
      await Promise.all((own.volumes ?? []).map(fetchDisplayMesh));
      const fp = wholeFootprint({ ...model, volumes: own.volumes }, base, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, base));
      const spot = findFreeSpot(fp, taken, bedOf(setup.machine), partGap(stateRef.current, 5));
      taken.push({
        minX: spot.x + fp.minX,
        maxX: spot.x + fp.maxX,
        minY: spot.y + fp.minY,
        maxY: spot.y + fp.maxY,
      });
      added.push({
        ...model,
        ...own,
        placement: { ...base, ...spot },
        footprint: fp,
        addedAt: performance.now(),
      });
      if (models.length > 4 && idx % 2 === 1) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }
    if (added.length > 0) dispatch({ type: "objectsAdded", objects: added });
  }, [dispatch]);

  /** Makes room for the filaments of files just opened, and says what each of their parts brings. */
  const takeDetails = useCallback((result: Pick<OpenResult, "models" | "details" | "filaments">) => {
    const plan = planSlots(stateRef.current, result);
    if (plan.slots) dispatch({ type: "syncSlots", slots: plan.slots });
    const byId = new Map(result.details.map((d) => [d.id, d]));
    return {
      brought: (model: ModelInfo) => broughtBy(model, byId.get(model.id), plan),
      /** Asks which spool has each colour, once the parts are on the plate. */
      ask: () => plan.ask && askColorSlots(plan.ask),
    };
  }, [dispatch]);

  /** Plate objects for new models (in plate coordinates). Only the first `stay`, or the ones it says, keep their spot; `skip` parts don't count as taken space. */
  const placeModels = useCallback(async (models: ModelInfo[], stay: number | ((i: number) => boolean), skip: number[], filament: number) => {
    const s = stateRef.current;
    if (!s.setup) return [];
    const taken = s.objects
      .filter((o) => !skip.includes(o.id))
      .map(boxOf);
    const parts: PlateObject[] = [];
    for (const [i, model] of models.entries()) {
      const mesh = await fetchDisplayMesh(model);
      const base: Placement = { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 };
      const fp = footprint(mesh.positions, orientMatrix(model.report, base));
      const { min, max } = model.report.bounds;
      const spot = (typeof stay === "number" ? i < stay : stay(i)) ? { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 } : findFreeSpot(fp, taken, bedOf(s.setup.machine), partGap(s, 5));
      taken.push({ minX: spot.x + fp.minX, maxX: spot.x + fp.maxX, minY: spot.y + fp.minY, maxY: spot.y + fp.maxY });
      parts.push({ ...model, filament, placement: { ...base, ...spot }, footprint: fp, addedAt: performance.now() });
    }
    return parts;
  }, []);

  /** Runs `make` on a part as it prints: with its attached parts joined and its negative parts taken out. */
  const withSolid = useCallback(async <T,>(object: PlateObject, make: (id: number, matrix: number[]) => Promise<T>): Promise<T> => {
    const solid = (object.volumes ?? []).filter(isSolid);
    if (solid.length === 0) return make(object.id, placedMatrix(object));
    const joined = await api.booleanModels(object.id, placedMatrix(object), solidItems(object, solid));
    try {
      return await make(joined.id, Mat4.scale(1, 1, 1).toArray());
    } finally {
      void api.removeModel(joined.id);
    }
  }, []);

  /** Puts new parts (in plate coordinates) in place of a part. Only the first `stay`, or the ones it says, keep their spot; `upright` ones weren't turned over. */
  const replaceWithParts = useCallback(
    async (object: PlateObject, models: ModelInfo[], stay: number | ((i: number) => boolean), upright: (i: number) => boolean, back?: (i: number) => number[] | undefined) => {
      const parts = await placeModels(models, stay, [object.id], object.filament);
      const paint = await paintLeft([object], models, back);
      const whole = parts.map((p, i) => ({ ...p, ...withPaint(paint[i]), ...(object.settings ? { settings: object.settings } : {}), ...(upright(i) ? rebased(object, models[i]!) : {}) }));
      if (whole.length > 0) dispatch({ type: "cutDone", id: object.id, parts: whole });
    },
    [dispatch, placeModels],
  );

  const cut = useCallback(
    async (id: number, options: CutOptions, together = false) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return;
      const pieces = await withSolid(object, (solid, matrix) => api.cutModel(solid, matrix, options, t.cut.pinName));
      const models = pieces.map((p) => p.model);
      const halves = pieces.filter((p) => p.role !== "dowel");
      // What wasn't turned over stays where it was: the lower half, or the upper one when it is alone.
      const asItWas = (i: number) => (pieces[i]!.role === "lower" ? options.lower : pieces[i]!.role === "upper" ? options.upper : null) === "keep";
      if (!together || halves.length < 2) {
        const back = (i: number) => {
          const { role } = pieces[i]!;
          const how = role === "dowel" ? null : options[role];
          return role === "dowel" || !how ? undefined : backToPlate(options, role, how);
        };
        await replaceWithParts(object, models, (i) => i === 0 && asItWas(0), asItWas, back);
        return;
      }
      const [lower, upper] = halves.map((p) => p.model) as [ModelInfo, ModelInfo];
      const [base, ...pins] = await placeModels([lower, ...models.slice(2)], 1, [id], object.filament);
      if (!base) return;
      await fetchDisplayMesh(upper);
      const [paint] = await paintLeft([object], [lower]);
      const middle = ({ report: { bounds: b } }: ModelInfo) => [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2] as const;
      const [from, to] = [middle(lower), middle(upper)];
      const half: ObjectVolume = {
        ...upper,
        kind: "part",
        offset: [to[0] - from[0], to[1] - from[1], to[2] - from[2]],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        settings: {},
      };
      const whole = {
        ...base,
        ...withPaint(paint),
        name: object.name,
        settings: object.settings,
        ranges: object.ranges,
        layerHeights: object.layerHeights,
        volumes: [half, ...carryVolumes(object, (object.volumes ?? []).filter((v) => !isSolid(v)), lower)],
      };
      dispatch({
        type: "cutDone",
        id,
        parts: [{ ...whole, footprint: wholeFootprint(whole, whole.placement, meshCache.getAny) ?? whole.footprint }, ...pins],
      });
    },
    [dispatch, placeModels, replaceWithParts, withSolid],
  );

  const boolean = useCallback(
    async (ids: number[], op: BoolOp) => {
      const objects = ids.map((id) => stateRef.current.objects.find((o) => o.id === id)).filter((o): o is PlateObject => o !== undefined);
      const [first, ...rest] = objects;
      if (!first || rest.length === 0) return;
      // Attached parts go along: each part is joined with its own before the parts meet.
      const join = (left: PlateObject[], done: { id: number; matrix: number[] }[]): Promise<ModelInfo> => {
        const [next, ...others] = left;
        if (next) return withSolid(next, (id, matrix) => join(others, [...done, { id, matrix }]));
        const [base, ...with_] = done;
        return api.booleanModels(base!.id, base!.matrix, with_.map((d) => ({ ...d, op })));
      };
      const model = await join(objects, []);
      const parts = await placeModels([model], 1, ids, first.filament);
      const [part] = parts;
      const [paint] = await paintLeft(objects, [model]);
      if (part)
        dispatch({
          type: "cutDone",
          id: first.id,
          also: rest.map((o) => o.id),
          parts: [
            {
              ...part,
              ...withPaint(paint),
              settings: first.settings,
              ranges: first.ranges,
              layerHeights: first.layerHeights,
              ...rebased(first, model),
            },
          ],
        });
    },
    [dispatch, placeModels, withSolid],
  );

  const applyVolumes = useCallback(
    async (id: number) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return;
      const solid = (object.volumes ?? []).filter(isSolid);
      if (solid.length === 0) return;
      const model = await api.booleanModels(
        id,
        placedMatrix(object),
        solidItems(object, solid),
      );
      const [part] = await placeModels([model], 1, [id], object.filament);
      if (!part) return;
      const [paint] = await paintLeft([object], [model]);
      // Modifiers and support volumes stay, still where they were on the plate.
      dispatch({
        type: "cutDone",
        id,
        parts: [
          { ...part, ...withPaint(paint), settings: object.settings, ranges: object.ranges, layerHeights: object.layerHeights, ...rebased(object, model) },
        ],
      });
    },
    [dispatch, placeModels],
  );

  const split = useCallback(
    async (id: number) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return 0;
      const models = await withSolid(object, api.splitModel);
      await replaceWithParts(object, models, models.length, () => true);
      return models.length;
    },
    [replaceWithParts, withSolid],
  );

  const splitToParts = useCallback(
    async (id: number) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return 0;
      const models = await api.splitModel(id, placedMatrix(object));
      const [main, ...others] = models;
      if (!main) return 0;
      const [part] = await placeModels([main], 1, [id], object.filament);
      if (!part) return 0;
      const mid = (m: ModelInfo): [number, number, number] => {
        const { min, max } = m.report.bounds;
        return [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
      };
      // Every piece keeps its place: its offset is from the main piece's center.
      const c = mid(main);
      const volumes: ObjectVolume[] = carryVolumes(object, object.volumes ?? [], main);
      for (const m of others) {
        await fetchDisplayMesh(m);
        const p = mid(m);
        volumes.push({ ...m, kind: "part", offset: [p[0] - c[0], p[1] - c[1], p[2] - c[2]], rotation: [0, 0, 0], scale: [1, 1, 1], settings: {} });
      }
      const [paint] = await paintLeft([{ ...object, volumes: [] }], [main]);
      const whole = { ...part, ...withPaint(paint), name: object.name, settings: object.settings, ranges: object.ranges, layerHeights: object.layerHeights, volumes };
      dispatch({ type: "cutDone", id, parts: [{ ...whole, footprint: wholeFootprint(whole, part.placement, meshCache.getAny) ?? part.footprint }] });
      return models.length;
    },
    [dispatch, placeModels],
  );

  const addCalibration = useCallback(
    async (kind: CalibrationKind, sweep: Sweep, slot: number, run: string) => {
      const items = calibrationItems(kind, sweep, stateRef.current.setup?.machine.nozzleDiameter || 0.4);
      const models: ModelInfo[] = [];
      for (const item of items) models.push(await api.addCalibration(item.shape, item.labels, item.height, item.name));
      // What changes along the height would change the other parts too.
      if (stateRef.current.objects.length > 0) dispatch({ type: "addPlate" });
      const parts = await placeModels(models, 0, [], slot + 1);
      const objects = parts.map((p, i) => {
        const item = items[i]!;
        return {
          ...p,
          ...(item.settings ? { settings: item.settings } : {}),
          ...(item.ranges ? { ranges: item.ranges } : {}),
          ...(item.layerHeights ? { layerHeights: item.layerHeights } : {}),
          ...(item.calibration ? { calibration: { ...item.calibration, run } } : {}),
        };
      });
      if (objects.length === 0) return false;
      dispatch({ type: "objectsAdded", objects });
      return true;
    },
    [dispatch, placeModels],
  );

  const addText = useCallback(
    async (options: TextOptions, attach?: { id: number; kind: VolumeKind }) => {
      const model = await api.addText(options);
      if (!attach) {
        await addModels([model]);
        return;
      }
      const object = stateRef.current.objects.find((o) => o.id === attach.id);
      if (!object) return;
      await fetchDisplayMesh(model);
      // On top of the part, half sunk in: embossed as a part, engraved as a negative.
      const own = wholeFootprint({ ...object, volumes: [] }, object.placement, meshCache.getAny) ?? object.footprint;
      const lift = own.height - own.lift + (attach.kind === "part" ? options.depth / 2 - 0.2 : -options.depth / 2 + 0.01);
      const spot = attachTo(object.placement, { offset: [(own.minX + own.maxX) / 2, (own.minY + own.maxY) / 2, lift], rotation: [0, 0, 0], scale: [1, 1, 1] });
      const volume: ObjectVolume = { ...model, kind: attach.kind, ...spot, settings: {} };
      dispatch({ type: "setObjectExtras", id: attach.id, extras: { volumes: [...(object.volumes ?? []), volume] } });
    },
    [addModels, dispatch],
  );

  const [projectPath, setProjectPath] = useState<string | null>(null);
  const projectPathRef = useRef<string | null>(null);
  const updateProjectPath = useCallback((next: string | null) => {
    projectPathRef.current = next;
    setProjectPath(next);
  }, []);
  // What the file on disk holds; the next state change after an open or a new project takes its place.
  const [saved, setSaved] = useState<ProjectSnapshot>(() => projectSnapshot(state));
  const savedRef = useRef<ProjectSnapshot>(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);
  const [tabs, setTabs] = useState<ProjectTabRecord[]>(() => [
    { id: "tab-1", untitledLabel: t.projects.untitled(1), path: null, state, saved },
  ]);
  const tabsRef = useRef<ProjectTabRecord[]>(tabs);
  const [activeTabId, setActiveTabId] = useState("tab-1");
  const activeTabIdRef = useRef("tab-1");
  const nextTabNumRef = useRef(2);
  const closingTabRef = useRef(false);
  const markSavedNext = useRef(false);
  useEffect(() => {
    if (!markSavedNext.current) return;
    markSavedNext.current = false;
    const snap = projectSnapshot(state);
    savedRef.current = snap;
    setSaved(snap);
  }, [state]);
  const activeUnsaved = hasUnsavedChanges(state, saved);
  const unsaved =
    activeUnsaved ||
    tabs.some((tab) => tab.id !== activeTabId && hasUnsavedChanges(tab.state, tab.saved));
  const unsavedRef = useRef(activeUnsaved);
  useEffect(() => {
    unsavedRef.current = activeUnsaved;
  }, [activeUnsaved]);
  useEffect(() => {
    // Rust holds a quit (Cmd+Q, the Dock) while any open tab has unsaved changes.
    if (inDesktopApp()) void invoke("set_unsaved_changes", { unsaved }).catch(() => {});
  }, [unsaved]);
  const projectTabs = useMemo(
    () => summarizeProjectTabs(tabs, activeTabId, state, projectPath, saved),
    [tabs, activeTabId, state, projectPath, saved],
  );
  // choosePrinter is defined further down; loading a project reaches it through this.
  const choosePrinterRef = useRef<(name: string) => Promise<void>>(async () => {});

  const commitTabs = useCallback((next: ProjectTabRecord[]) => {
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const snapshotActiveInto = useCallback((list: readonly ProjectTabRecord[]): ProjectTabRecord[] => {
    const activeId = activeTabIdRef.current;
    return list.map((tab) =>
      tab.id === activeId
        ? { ...tab, path: projectPathRef.current, state: stateRef.current, saved: savedRef.current }
        : tab,
    );
  }, []);

  /** A slice or a file still loading belongs to the open tab: leaving it now would drop the result in another one. */
  const waitForWork = useCallback((): boolean => {
    const slicing = allSlices(stateRef.current).some((sl) => sl.status === "slicing");
    if (!slicing && loadingCountRef.current === 0) return false;
    toast(slicing ? t.projects.waitSlicing : t.projects.waitLoading);
    return true;
  }, []);

  const newProjectTab = useCallback(() => {
    const s = stateRef.current;
    if (waitForWork()) return;
    const withSaved = snapshotActiveInto(tabsRef.current);
    const num = nextTabNumRef.current++;
    const freshState = blankProjectState(s, "prepare");
    const freshSaved = projectSnapshot(freshState);
    const newTab: ProjectTabRecord = {
      id: `tab-${num}`,
      untitledLabel: t.projects.untitled(num),
      path: null,
      state: freshState,
      saved: freshSaved,
    };
    const nextTabs = [...withSaved, newTab];
    commitTabs(nextTabs);
    activeTabIdRef.current = newTab.id;
    setActiveTabId(newTab.id);
    updateProjectPath(null);
    savedRef.current = freshSaved;
    setSaved(freshSaved);
    markSavedNext.current = false;
    dispatch({ type: "restoreSession", session: freshState });
  }, [commitTabs, dispatch, snapshotActiveInto, updateProjectPath, waitForWork]);

  const switchProjectTab = useCallback(
    (tabId: string) => {
      const s = stateRef.current;
      if (tabId === activeTabIdRef.current) {
        if (s.view !== "prepare" && s.view !== "preview") dispatch({ type: "setView", view: "prepare" });
        return;
      }
      if (waitForWork()) return;
      const withSaved = snapshotActiveInto(tabsRef.current);
      const target = withSaved.find((tab) => tab.id === tabId);
      if (!target) return;
      const nextState: SlicerState =
        target.state.view === "preview" || target.state.view === "prepare"
          ? target.state
          : { ...target.state, view: "prepare" };
      commitTabs(withSaved);
      activeTabIdRef.current = target.id;
      setActiveTabId(target.id);
      updateProjectPath(target.path);
      savedRef.current = target.saved;
      setSaved(target.saved);
      markSavedNext.current = false;
      dispatch({ type: "restoreSession", session: nextState });
    },
    [commitTabs, dispatch, snapshotActiveInto, updateProjectPath, waitForWork],
  );

  const pickImportTarget = useCallback(
    async (itemCount: number, itemLabel?: string): Promise<boolean> => {
      const withSaved = snapshotActiveInto(tabsRef.current);
      const summaries = summarizeProjectTabs(
        withSaved,
        activeTabIdRef.current,
        stateRef.current,
        projectPathRef.current,
        savedRef.current,
      );
      if (summaries.length === 1 && summaries[0]!.partCount === 0 && summaries[0]!.path === null) {
        return true;
      }
      const choices = [
        ...summaries.map((tab) => ({
          id: `tab:${tab.id}`,
          label: tab.title,
          hint: t.projects.tabPartsHint(tab.partCount),
          badge: tab.id === activeTabIdRef.current ? t.projects.activeTabBadge : undefined,
          variant: "outline" as const,
        })),
        {
          id: "__new__",
          label: t.projects.importToNewTab,
          hint: t.projects.importToNewTabHint,
          variant: "default" as const,
        },
        {
          id: "__cancel__",
          label: t.warnings.cancel,
          variant: "ghost" as const,
        },
      ];
      const choice = await confirm({
        layout: "stack",
        title: t.projects.importTargetTitle(itemCount),
        description: t.projects.importTargetDesc(itemCount, itemLabel),
        choices,
      });
      if (!choice || choice === "__cancel__") return false;
      if (choice === "__new__") {
        newProjectTab();
        return true;
      }
      if (choice.startsWith("tab:")) {
        switchProjectTab(choice.slice(4));
        return true;
      }
      return false;
    },
    [newProjectTab, snapshotActiveInto, switchProjectTab],
  );

  const loadProject = useCallback(async (path: string, app: ProjectFile, models: ModelInfo[], fromSite = false) => {
    if (app.printer && app.printer !== stateRef.current.setup?.machine.name) await choosePrinterRef.current(app.printer);
    const plates = await projectPlates(app, models);
    const { setup } = stateRef.current;
    const gone = setup ? missingProfiles(app, setup) : [];
    if (gone.length > 0) toast.warning(t.projects.profilesGone(gone.map((n) => n.replace(/ @.*$/, "")).join(", ")), { duration: 10_000 });
    markSavedNext.current = gone.length === 0;
    const asked = app.slots ?? [];
    dispatch(projectAction(app, plates));
    if (app.askColors && asked.length > 0 && setup?.machine.multiMaterial) askColorSlots(asked);
    if (fromSite) {
      // Its file is in a temporary folder: saving asks for a place, and the list of recents skips it.
      updateProjectPath(null);
      const title = deriveTabTitle({ path, untitledLabel: "" });
      if (title) commitTabs(tabsRef.current.map((tab) => (tab.id === activeTabIdRef.current ? { ...tab, untitledLabel: title } : tab)));
      return;
    }
    updateProjectPath(path);
    setRecent(rememberFiles([path]));
  }, [commitTabs, dispatch, updateProjectPath]);

  const saveProject = useCallback(
    async (as = false) => {
      const s = stateRef.current;
      const plates = allPlates(s);
      const every = plates.flatMap((objects, plate) => objects.map((o) => ({ o, plate })));
      if (!s.setup || every.length === 0) return false;
      let path = as ? null : projectPathRef.current;
      if (!path) {
        const first = every[0]?.o.name.replace(/\.(stl|3mf|obj|amf|svg|step|stp)$/i, "") ?? t.common.projectFile;
        path = await save({ defaultPath: `${first}.3mf`, filters: [{ name: t.common.projectType, extensions: ["3mf"] }] });
        if (!path) return false;
      }
      // Other plates sit to the right of the first, as in Orca, so they don't overlap when opened there.
      const step = s.setup.machine.bedSize[0] * 1.2;
      const app: ProjectFile = {
        printer: s.setup.machine.name,
        ...sharedSetup(s),
        slots: s.slots,
        flush: s.flush,
        objects: [],
        plates: plateMarks(s),
        sliced: slicedNumbers(s),
      };
      // Volumes go in the file after every part, each at its place on the plate.
      const volumeItems: { id: number; matrix: number[] }[] = [];
      app.objects = every.map(({ o, plate }) => ({
        filament: o.filament,
        placement: o.placement,
        plate,
        ...(o.printable === false ? { printable: false } : {}),
        ...(o.origin ? { origin: o.origin } : {}),
        ...(o.settings && Object.keys(o.settings).length > 0 ? { settings: o.settings } : {}),
        ...(o.ranges && o.ranges.length > 0 ? { ranges: o.ranges } : {}),
        ...(o.layerHeights && o.layerHeights.length > 0 ? { layerHeights: o.layerHeights } : {}),
        ...(o.calibration ? { calibration: o.calibration } : {}),
        ...(isEmptyPaint(o.paint) ? {} : { paint: o.paint }),
        ...(o.brimEars && o.brimEars.length > 0 ? { brimEars: o.brimEars } : {}),
        ...(o.volumes && o.volumes.length > 0
          ? {
              volumes: o.volumes.map((v) => {
                volumeItems.push({
                  id: v.id,
                  matrix: Mat4.translation(plate * step, 0, 0)
                    .multiply(volumeMatrix(o, v))
                    .toArray(),
                });
                return {
                  item: every.length + volumeItems.length - 1,
                  kind: v.kind,
                  offset: v.offset,
                  rotation: v.rotation,
                  scale: v.scale,
                  settings: v.settings,
                  ...(v.filament ? { filament: v.filament } : {}),
                  onPart: true as const,
                };
              }),
            }
          : {}),
      }));
      const objects = every.map(({ o, plate }) => ({
        id: o.id,
        matrix: Mat4.translation(plate * step, 0, 0)
          .multiply(placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint))
          .toArray(),
      }));
      await api.saveProject(path, [...objects, ...volumeItems], app);
      savedRef.current = projectSnapshot(s);
      setSaved(savedRef.current);
      updateProjectPath(path);
      setRecent(rememberFiles([path]));
      return true;
    },
    [updateProjectPath],
  );

  const confirmDiscard = useCallback(async () => {
    const allTabs = snapshotActiveInto(tabsRef.current);
    const dirtyTabs = allTabs.filter((tab) => hasUnsavedChanges(tab.state, tab.saved));
    if (dirtyTabs.length === 0) return true;
    if (dirtyTabs.length > 1) {
      const choice = await confirm({
        title: t.projects.unsavedManyTitle(dirtyTabs.length),
        description: t.projects.unsavedManyDesc(dirtyTabs.map(deriveTabTitle).join(", ")),
        choices: [
          { id: "discard", label: t.warnings.discard, variant: "destructive" },
          { id: "cancel", label: t.warnings.cancel, variant: "default" },
        ],
      });
      return choice === "discard";
    }
    const onlyDirty = dirtyTabs[0]!;
    // A project that was in the background is not drawn yet.
    const activeAtOpen = activeTabIdRef.current;
    if (onlyDirty.id !== activeAtOpen) {
      switchProjectTab(onlyDirty.id);
    }
    const name = onlyDirty.path?.split(/[\\/]/).pop();
    const choice = await confirm({
      picture: activeAtOpen === onlyDirty.id ? photographPlate() : null,
      title: t.warnings.unsavedTitle,
      description: name ? t.warnings.unsavedNamed(name) : t.warnings.unsavedNew,
      choices: [
        { id: "discard", label: t.warnings.discard, variant: "destructive" },
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "save", label: t.warnings.save, variant: "default" },
      ],
    });
    if (choice === "discard") return true;
    if (choice !== "save") return false;
    try {
      if (await saveProject()) return true;
    } catch {
      toast.error(t.warnings.saveFailed);
    }
    return false;
  }, [saveProject, snapshotActiveInto, switchProjectTab]);

  const exportPlate = useCallback(async (ids?: number[]) => {
    const s = stateRef.current;
    const parts = ids ? s.objects.filter((o) => ids.includes(o.id)) : s.objects;
    if (parts.length === 0) return false;
    const first = parts[0]?.name.replace(/\.(stl|3mf|obj|amf|svg|step|stp)$/i, "") ?? "placa";
    const path = await save({
      defaultPath: ids ? `${first}.stl` : `${first}-placa.stl`,
      filters: [
        { name: "STL", extensions: ["stl"] },
        { name: "3MF", extensions: ["3mf"] },
      ],
    });
    if (!path) return false;
    // As they print: attached parts joined, negative ones taken out.
    const write = (rest: PlateObject[], done: { id: number; matrix: number[] }[]): Promise<void> => {
      const [next, ...later] = rest;
      return next ? withSolid(next, (id, matrix) => write(later, [...done, { id, matrix }])) : api.exportPlate(path, done);
    };
    await write(parts, []);
    return true;
  }, [withSolid]);

  const openFiles = useCallback(
    async (paths?: string[], { fromSite = false }: { fromSite?: boolean } = {}) => {
      let files = paths;
      if (!files) {
        const theirs = pluginHost.importExtensions();
        const [builtIn] = MODEL_FILTER;
        const filters = theirs.length > 0 ? [{ ...builtIn!, extensions: [...builtIn!.extensions, ...theirs] }] : MODEL_FILTER;
        const picked = await open({ multiple: true, filters });
        if (!picked) return;
        files = Array.isArray(picked) ? picked : [picked];
      }
      // Brixell projects open with their plate and settings; other 3MFs as plain parts.
      const rest: string[] = [];
      for (const path of files) {
        if (pluginHost.opens(path)) {
          await withModelLoading({ label: t.plate.loadingModel, detail: fileBasename(path) }, () => pluginHost.importFile(path));
          continue;
        }
        if (!/\.3mf$/i.test(path)) {
          rest.push(path);
          continue;
        }
        try {
          const project = await withModelLoading({ label: t.plate.loadingModel, detail: fileBasename(path) }, () => api.openProject(path));
          if (!project) {
            rest.push(path);
          } else {
            const currentTabs = snapshotActiveInto(tabsRef.current);
            const existing = currentTabs.find((tab) => tab.path === path);
            if (existing) {
              for (const m of project.models) void api.removeModel(m.id);
              switchProjectTab(existing.id);
            } else {
              const hasContent =
                allPlates(stateRef.current).some((p) => p.length > 0) || projectPathRef.current !== null;
              if (hasContent) {
                // Without a tab of its own it would take the place of the open project.
                if (waitForWork()) {
                  for (const m of project.models) void api.removeModel(m.id);
                  continue;
                }
                newProjectTab();
              }
              await withModelLoading({ label: t.plate.loadingProject, detail: fileBasename(path) }, () =>
                loadProject(path, project.app, project.models, fromSite),
              );
            }
          }
        } catch (err) {
          setOpenErrors([{ path, error: asAppError(err) }]);
        }
      }
      if (rest.length === 0) return;
      files = rest;
      if (!(await pickImportTarget(files.length, files.length === 1 ? fileBasename(files[0]!) : undefined))) return;
      try {
        await withModelLoading(
          {
            label: files.length > 1 ? t.plate.loadingModels(files.length) : t.plate.loadingModel,
            detail: files.length === 1 ? fileBasename(files[0]!) : undefined,
          },
          async () => {
            const result = await api.openModels(files);
            setOpenErrors(result.errors);
            const failed = new Set(result.errors.map((e) => e.path));
            const opened = files.filter((f) => !failed.has(f));
            if (opened.length > 0 && !fromSite) setRecent(rememberFiles(opened));
            const { brought, ask } = takeDetails(result);
            await addModels(result.models, brought);
            if (result.models.length > 0) askAboutNewParts();
            ask();
          },
        );
      } catch (err) {
        setOpenErrors(files.map((path) => ({ path, error: asAppError(err) })));
      }
    },
    [addModels, takeDetails, loadProject, withModelLoading, snapshotActiveInto, switchProjectTab, newProjectTab, pickImportTarget, waitForWork],
  );

  const openLink = useCallback(
    async (url: string) => {
      const path = await withModelLoading({ label: t.links.downloading }, () => api.downloadLink(url));
      await openFiles([path], { fromSite: true });
    },
    [openFiles, withModelLoading],
  );

  const addPrimitive = useCallback(
    async (kind: PrimitiveKind) => {
      try {
        const { slots, setup } = stateRef.current;
        const material = (name: string) => setup?.filaments.find((f) => f.name === name)?.material;
        const colors = kind === "brixColors" ? brixPaint(slots.map((s) => s.color), slots.map((s) => material(s.filament))) : undefined;
        await addModels([await api.addPrimitive(kind, SHAPE_SIZE[kind] ?? 20)], () => ({ filament: colors?.filament ?? 1, ...(colors?.paint ? { paint: colors.paint } : {}) }));
      } catch (err) {
        setOpenErrors([{ path: kind, error: asAppError(err) }]);
      }
    },
    [addModels],
  );

  const addVolume = useCallback(async (id: number, kind: VolumeKind, shape: PrimitiveKind | "file") => {
    const object = stateRef.current.objects.find((o) => o.id === id);
    if (!object) return null;
    let model: ModelInfo | undefined;
    if (shape === "file") {
      const picked = await open({ multiple: false, filters: MODEL_FILTER });
      if (typeof picked !== "string") return null;
      const result = await api.openModels([picked]);
      const first = result.errors[0];
      if (first) throw first.error;
      [model] = result.models;
      for (const extra of result.models.slice(1)) void api.removeModel(extra.id);
    } else {
      // About half the part's smallest side, so it shows inside it.
      const fp = object.footprint;
      const side = Math.min(fp.maxX - fp.minX, fp.maxY - fp.minY, fp.height);
      model = await api.addPrimitive(shape, Math.max(5, Math.round(side * 0.5)));
    }
    if (!model) return null;
    await fetchDisplayMesh(model);
    const now = stateRef.current.objects.find((o) => o.id === id);
    if (!now) return null;
    const volume: ObjectVolume = { ...model, kind, ...attachTo(now.placement, { offset: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }), settings: {} };
    dispatch({ type: "setObjectExtras", id, extras: { volumes: [...(now.volumes ?? []), volume] } });
    return volume;
  }, [dispatch]);

  const place = useCallback((id: number, placement: Placement) => {
    const object = stateRef.current.objects.find((o) => o.id === id);
    if (!object) return;
    const from = object.placement;
    const sameOrientation =
      from.scale === placement.scale &&
      from.rotation.every((r, i) => r === placement.rotation[i]) &&
      [0, 1, 2].every((i) => (from.axes?.[i] ?? 1) === (placement.axes?.[i] ?? 1));
    // Moving keeps the footprint; turning or resizing needs a new one.
    const fp = sameOrientation ? object.footprint : wholeFootprint(object, placement, meshCache.getAny);
    if (!fp) return;
    dispatch({ type: "place", id, placement, footprint: fp });
  }, [dispatch]);

  const layFace = useCallback(
    (id: number, localNormal: Vec3Like) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return;
      place(id, {
        ...object.placement,
        rotation: layOnFace(object.placement.rotation, stretchedNormal(localNormal, object.placement.axes)),
      });
    },
    [place],
  );

  const autoOrient = useCallback(
    (ids?: number[]): number => {
      const s = stateRef.current;
      if (!s.setup) return 0;
      const targets = ids ?? (s.selection.length > 0 ? s.selection : s.objects.map((o) => o.id));
      const [bedW, bedD] = s.setup.machine.bedSize;
      const margin = 2;
      const places: { id: number; placement: Placement; footprint: Footprint }[] = [];
      for (const id of targets) {
        const object = stateRef.current.objects.find((o) => o.id === id);
        const mesh = object && wholeMesh(object, meshCache.getAny);
        if (!object || !mesh || keepsUpright(object)) continue;
        // The process's own overhang angle, the part's scale and its paint weigh in.
        const angle = Number(effectiveValues(s).support_threshold_angle ?? 45);
        const sc = object.placement.scale;
        const ax = object.placement.axes ?? [1, 1, 1];
        const normal = bestBaseNormal(mesh.positions, mesh.indices, Number.isFinite(angle) && angle >= 15 && angle <= 75 ? angle : 45, {
          scale: [sc * ax[0], sc * ax[1], sc * ax[2]],
          paintedColors: paintedColors(object.paint),
          baseFilament: object.filament,
        });
        if (!normal) continue;
        const nextRot = layOnFace([0, 0, 0], normal);
        const sameRot = nextRot.every((deg, idx) => Math.abs(deg - object.placement.rotation[idx]!) < 0.5);
        const fp = footprint(mesh.positions, orientMatrix(object.report, { ...object.placement, rotation: nextRot }));
        const minX = margin - fp.minX;
        const maxX = Math.max(minX, bedW - margin - fp.maxX);
        const minY = margin - fp.minY;
        const maxY = Math.max(minY, bedD - margin - fp.maxY);
        const clampedX = Math.min(maxX, Math.max(minX, object.placement.x));
        const clampedY = Math.min(maxY, Math.max(minY, object.placement.y));
        if (!sameRot || Math.abs(clampedX - object.placement.x) > 0.5 || Math.abs(clampedY - object.placement.y) > 0.5) {
          places.push({ id, placement: { ...object.placement, x: clampedX, y: clampedY, rotation: nextRot }, footprint: fp });
        }
      }
      if (places.length > 0) dispatch({ type: "placeMany", places });
      return places.length;
    },
    [dispatch],
  );

  const arrangeAll = useCallback((gap = 5) => {
    const s = stateRef.current;
    if (!s.setup) return;
    const withAlt = s.objects.map((o) => {
      const flatZ = Math.abs(o.placement.rotation[0]) < 0.01 && Math.abs(o.placement.rotation[1]) < 0.01;
      return { ...o, footprint90: flatZ ? rotateFootprint90(o.footprint) : o.footprint, turns: turnsOf(o) };
    });
    const { machine } = s.setup;
    // Room for brims too, when it all fits that way.
    const roomy = arrangeSmart(withAlt, bedOf(machine), partGap(s, gap, 12));
    const fits = partsOnPlate(roomy, bedOf(machine), machine.maxHeight).outside.length === 0;
    const packed = fits ? roomy : arrangeSmart(withAlt, bedOf(machine), partGap(s, gap));
    const places = packed.map(({ id, placement, footprint: fp }) => ({ id, placement, footprint: fp }));
    dispatch({ type: "placeMany", places });
  }, [dispatch]);

  /**
   * Copies keep the part's turn, size and filament and land in free spots
   * (instances, as Orca calls them), all in one undo step.
   */
  const duplicateMany = useCallback(
    async (which?: number[] | PlateObject[]) => {
      const s = stateRef.current;
      if (!s.setup) return;
      const bed = bedOf(s.setup.machine);
      const taken = s.objects.map(boxOf);
      const copies: PlateObject[] = [];
      // Parts copied before may be on another plate by now, or gone but still there to undo.
      const alive = idsInHistory(s);
      const parts = (which ?? s.selection).map((o) => (typeof o === "number" ? s.objects.find((x) => x.id === o) : alive.has(o.id) ? o : undefined));
      for (const object of parts) {
        if (!object) continue;
        const { id } = object;
        const copy = await api.duplicateModel(id);
        if (!meshCache.share(id, copy.id)) await fetchDisplayMesh(copy);
        const placed: PlateObject = {
          ...object,
          ...copy,
          placement: { ...object.placement, ...findFreeSpot(object.footprint, taken, bed, partGap(s, 5)) },
          addedAt: performance.now(),
          instanceOf: object.instanceOf ?? object.id,
        };
        taken.push(boxOf(placed));
        copies.push(placed);
      }
      if (copies.length > 0) dispatch({ type: "objectsAdded", objects: copies });
    },
    [dispatch],
  );
  const duplicate = useCallback((id: number) => duplicateMany([id]), [duplicateMany]);

  const fitToBed = useCallback(
    (id: number) => {
      const s = stateRef.current;
      const object = s.objects.find((o) => o.id === id);
      if (!object || !s.setup) return;
      const { maxHeight } = s.setup.machine;
      const bedSize = bedOf(s.setup.machine);
      const scale = fitScale(object.placement, object.footprint, bedSize, maxHeight);
      place(id, { ...object.placement, scale, x: bedSize[0] / 2, y: bedSize[1] / 2 });
    },
    [place],
  );

  const convertUnits = useCallback(
    (id: number, factor: number) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (object) place(id, { ...object.placement, scale: object.placement.scale * factor });
    },
    [place],
  );

  const fillPlate = useCallback(async (id: number) => {
    const s = stateRef.current;
    const object = s.objects.find((o) => o.id === id);
    if (!object || !s.setup) return 0;
    const [rx, ry, rz] = object.placement.rotation;
    const fp0 = object.footprint;
    const flatZ = Math.abs(rx) < 0.01 && Math.abs(ry) < 0.01;
    // A part lying on another side stays as it is: turned, it would tip over.
    const spun = (by: number): Placement["rotation"] => (flatZ ? [rx, ry, rz + by] : object.placement.rotation);
    const fp90 = flatZ ? rotateFootprint90(fp0) : fp0;

    const otherTaken = s.objects
      .filter((o) => o.id !== id)
      .map(boxOf);

    const packed = packMaxCopies(fp0, fp90, otherTaken, bedOf(s.setup.machine), partGap(s, 4));
    if (packed.copies.length === 0) return 0;

    const original = packed.original;
    const moved = original && {
      id,
      placement: { ...object.placement, x: original.x, y: original.y, rotation: spun(original.deltaRz) },
      footprint: original.deltaRz === 90 ? fp90 : fp0,
    };

    const copies: PlateObject[] = [];
    for (const spot of packed.copies) {
      const copy = await api.duplicateModel(id);
      meshCache.share(id, copy.id);
      const copyFp = spot.deltaRz === 90 ? fp90 : fp0;
      copies.push({
        ...object,
        ...copy,
        placement: {
          ...object.placement,
          x: spot.x,
          y: spot.y,
          rotation: spun(spot.deltaRz),
        },
        footprint: copyFp,
        addedAt: performance.now() + copies.length * 20,
        instanceOf: object.instanceOf ?? object.id,
      });
    }
    if (copies.length > 0) dispatch({ type: "objectsAdded", objects: copies, ...(moved ? { moved } : {}) });
    return copies.length;
  }, [dispatch]);

  /** "−": takes away the newest copy of the selected part, never the last one. */
  const removeInstance = useCallback(() => {
    const s = stateRef.current;
    const object = s.objects.find((o) => o.id === s.selectedId);
    if (!object) return;
    const group = object.instanceOf ?? object.id;
    const members = s.objects.filter((o) => (o.instanceOf ?? o.id) === group);
    if (members.length < 2) return;
    const newest = members.at(-1)!;
    dispatch({ type: "remove", id: newest.id });
    if (newest.id === object.id) dispatch({ type: "select", id: members.at(-2)!.id });
  }, [dispatch]);

  // A removed part stays loaded while undo can still bring it back.
  const remove = useCallback((id: number) => dispatch({ type: "remove", id }), [dispatch]);
  const undo = useCallback(() => dispatch({ type: "undo" }), [dispatch]);
  const removeSelected = useCallback(() => dispatch({ type: "removeMany", ids: stateRef.current.selection }), [dispatch]);
  const redo = useCallback(() => dispatch({ type: "redo" }), [dispatch]);

  // Frees Rust models that no open project tab (or its undo history) uses any more,
  // and keeps JS meshCache strictly scoped to the active tab (inactive tabs re-hydrate on switch).
  const liveIds = useRef(new Set<number>());
  useEffect(() => {
    const now = allLiveModelIds(tabs, activeTabId, state);
    for (const id of liveIds.current) {
      if (!now.has(id)) {
        meshCache.delete(id);
        if (inDesktopApp()) void api.removeModel(id);
      }
    }
    liveIds.current = now;

    const activeIds = activeTabModelIds(state);
    meshCache.evictExcept(activeIds);

    if (!inDesktopApp()) return;
    let cancelled = false;
    const missing: ModelInfo[] = [];
    for (const plate of allPlates(state)) {
      for (const o of plate) {
        if (!meshCache.has(o.id)) missing.push(o);
        for (const v of o.volumes ?? []) {
          if (!meshCache.has(v.id)) missing.push(v);
        }
      }
    }
    if (missing.length > 0) {
      void Promise.all(
        missing.map(async (m) => {
          if (cancelled || meshCache.has(m.id)) return;
          await fetchDisplayMesh(m).catch(() => {});
        }),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [tabs, activeTabId, state]);

  const clearPlate = useCallback(() => {
    void (async () => {
      const parts = stateRef.current.objects;
      if (parts.length === 0) return;
      const choice = await confirm({
        title: t.warnings.clearTitle,
        description: t.warnings.clearText(parts.length),
        picture: photographPlate(),
        choices: [
          { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
          { id: "clear", label: t.warnings.clear, variant: "destructive" },
        ],
      });
      if (choice !== "clear") return;
      for (const o of stateRef.current.objects) remove(o.id);
    })();
  }, [remove]);

  const closeProjectTab = useCallback(
    async (tabId: string) => {
      if (closingTabRef.current) return;
      closingTabRef.current = true;
      try {
        if (waitForWork()) return;
        const withSaved = snapshotActiveInto(tabsRef.current);
        const idx = withSaved.findIndex((tab) => tab.id === tabId);
        if (idx === -1) return;
        const target = withSaved[idx]!;
        const title = deriveTabTitle(target);
        const partCount = allPlates(target.state).reduce((sum, plate) => sum + plate.length, 0);
        const isDirty = hasUnsavedChanges(target.state, target.saved);

        if (isDirty) {
          const choice = await confirm({
            title: t.projects.closeTabTitle(title),
            description: t.projects.closeUnsavedDesc(partCount),
            picture: tabId === activeTabIdRef.current ? photographPlate() : null,
            choices: [
              { id: "discard", label: t.warnings.discard, variant: "destructive" },
              { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
              { id: "save", label: t.projects.saveAndClose, variant: "default" },
            ],
          });
          if (choice === "save") {
            if (tabId !== activeTabIdRef.current) {
              switchProjectTab(tabId);
            }
            try {
              if (!(await saveProject())) return;
            } catch {
              toast.error(t.warnings.saveFailed);
              return;
            }
          } else if (choice !== "discard") {
            return;
          }
        } else if (partCount > 0) {
          const choice = await confirm({
            title: t.projects.closeTabTitle(title),
            description: t.projects.closeSavedDesc(partCount),
            picture: tabId === activeTabIdRef.current ? photographPlate() : null,
            choices: [
              { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
              { id: "close", label: t.projects.closeConfirm, variant: "destructive" },
            ],
          });
          if (choice !== "close") return;
        } else {
          if (withSaved.length === 1) return;
          const choice = await confirm({
            title: t.projects.closeTabTitle(title),
            description: t.projects.closeEmptyDesc,
            choices: [
              { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
              { id: "close", label: t.projects.closeConfirm, variant: "default" },
            ],
          });
          if (choice !== "close") return;
        }

        const freshList = snapshotActiveInto(tabsRef.current).filter((tab) => tab.id !== tabId);
        if (freshList.length === 0) {
          nextTabNumRef.current = 2;
          const freshState = blankProjectState(stateRef.current, "prepare");
          const freshSaved = projectSnapshot(freshState);
          const replacement: ProjectTabRecord = {
            id: "tab-1",
            untitledLabel: t.projects.untitled(1),
            path: null,
            state: freshState,
            saved: freshSaved,
          };
          commitTabs([replacement]);
          activeTabIdRef.current = replacement.id;
          setActiveTabId(replacement.id);
          updateProjectPath(null);
          savedRef.current = freshSaved;
          setSaved(freshSaved);
          markSavedNext.current = false;
          dispatch({ type: "restoreSession", session: freshState });
          return;
        }

        commitTabs(freshList);
        if (tabId === activeTabIdRef.current) {
          const nextTab = freshList[Math.min(idx, freshList.length - 1)]!;
          activeTabIdRef.current = nextTab.id;
          setActiveTabId(nextTab.id);
          updateProjectPath(nextTab.path);
          savedRef.current = nextTab.saved;
          setSaved(nextTab.saved);
          markSavedNext.current = false;
          dispatch({ type: "restoreSession", session: nextTab.state });
        }
      } finally {
        closingTabRef.current = false;
      }
    },
    [commitTabs, dispatch, saveProject, snapshotActiveInto, switchProjectTab, updateProjectPath, waitForWork],
  );

  const newProject = useCallback(async () => {
    const s = stateRef.current;
    const isEmpty = allPlates(s).every((p) => p.length === 0) && s.plates.length === 1 && projectPathRef.current === null;
    if (isEmpty) {
      dispatch({ type: "setView", view: "prepare" });
      return;
    }
    newProjectTab();
  }, [dispatch, newProjectTab]);

  /** The files of the plate show the time and weight of their last slice on the home screen. */
  const noteRecentSlice = useCallback((s: SlicerState, result: SliceResult) => {
    const paths = [...new Set([...s.objects.map((o) => o.source), ...(projectPathRef.current ? [projectPathRef.current] : [])].filter(Boolean))];
    const totalGrams = result.summary.gramsPerFilament.reduce((sum, g) => sum + g, 0);
    if (paths.length > 0) setRecent(recordRecentSlice(paths, result.summary.printSeconds, totalGrams));
  }, []);

  const slice = useCallback(async () => {
    const s = stateRef.current;
    if (!s.setup || s.objects.length === 0 || allSlices(s).some((sl) => sl.status === "slicing")) return;
    const left = partsOnPlate(s.objects, bedOf(s.setup.machine), s.setup.machine.maxHeight).outside;
    if (left.length > 0) toast(t.slice.leftOut(left.length), { description: t.slice.leftOutHint });
    const at = performance.now();
    dispatch({ type: "sliceStarted", at });
    try {
      const result = await sliceObjects(s, s.objects, colorsOf(s.slice));
      // The lines arrive while the animation climbs to the top.
      await Promise.all([endShow(), ["prepare", "preview"].includes(stateRef.current.view) ? preparePreview(result) : null]);
      dispatch({ type: "sliceDone", result, at });
      noteRecentSlice(s, result);
      pluginHost.afterSlice(result);
    } catch (err) {
      const error = asAppError(err);
      if (error.code === "cancelled") dispatch({ type: "sliceCancelled", at });
      else dispatch({ type: "sliceFailed", error, at });
    }
  }, [dispatch, noteRecentSlice]);

  const printOneByOne = useCallback(async (places: OneByOnePlan["places"]) => {
    const before = stateRef.current.overrides[SEQUENCE];
    const moved = new Set(places.map((p) => p.id));
    const home = stateRef.current.objects.filter((o) => moved.has(o.id)).map(({ id, placement, footprint }) => ({ id, placement, footprint }));
    dispatch({ type: "placeMany", places, values: { [SEQUENCE]: "by object" } });
    await slice();
    if (stateRef.current.slice.status !== "error") return true;
    dispatch({ type: "placeMany", places: home });
    dispatch(before === undefined ? { type: "clearOverride", id: SEQUENCE } : { type: "setOverride", id: SEQUENCE, value: before });
    await slice();
    return false;
  }, [dispatch, slice]);

  const setManualSwap = useCallback(
    (on: boolean) => {
      localStorage.setItem(MANUAL_SWAP_KEY, on ? "1" : "0");
      dispatch({ type: "setManualSwap", on });
    },
    [dispatch],
  );

  const addPieces = useCallback(
    async (pieces: MakerOptions[], colors: PieceColors, choose: boolean) => {
      const made = await api.makePieces(pieces, t.maker.foot);
      const inUse = () => allPlates(stateRef.current).some((p) => p.length > 0);
      if (inUse()) newProjectTab();
      const setup = stateRef.current.setup;
      if (inUse() || !setup) {
        for (const m of [...made.models, ...made.details.flatMap((d) => d.volumes.map((v) => v.model))]) void api.removeModel(m.id);
        return false;
      }
      const two = colors.base !== colors.letters;
      if (two && !severalFilaments(stateRef.current)) setManualSwap(true);
      const plan = two
        ? planSlots(stateRef.current, { ...made, filaments: { "": [colors.base, colors.letters].map((color) => ({ color, material: "" })) } })
        : planOneColor(stateRef.current, colors.base);
      if (plan.slots) dispatch({ type: "syncSlots", slots: plan.slots });

      const told = new Map(made.details.map((d) => [d.id, d]));
      const ready = await Promise.all(
        made.models.map(async (model): Promise<PlateObject> => {
          const own = broughtBy(model, told.get(model.id), plan);
          const placement: Placement = { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 };
          const mesh = await fetchDisplayMesh(model);
          await Promise.all((own.volumes ?? []).map(fetchDisplayMesh));
          const fp = wholeFootprint({ ...model, volumes: own.volumes }, placement, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, placement));
          return { ...model, ...own, placement, footprint: fp, addedAt: performance.now() };
        }),
      );
      // Feet are taller than the letters: beside them, every layer of letters would take a change of colour.
      const isFoot = (o: PlateObject) => made.feet.includes(o.id);
      const groups = two ? [ready.filter((o) => !isFoot(o)), ready.filter(isFoot)] : [ready];
      const byId = new Map(ready.map((o) => [o.id, o]));
      const plates = groups.flatMap((group) => {
        const own: PlateObject[][] = [];
        for (const spot of arrangeAcrossPlates(group, bedOf(setup.machine), partGap(stateRef.current, 6))) (own[spot.plate] ??= []).push({ ...byId.get(spot.id)!, placement: spot.placement });
        return own;
      });
      dispatch({ type: "platesImported", plates, plate: 0 });
      dispatch({ type: "setView", view: "prepare" });
      const apart = two ? plates.findIndex((p) => p.some(isFoot)) : -1;
      if (apart >= 0) toast.info(t.maker.feetApart(apart + 1), { duration: 12_000 });
      if (choose) letBrixChoose();
      if (plan.ask) askColorSlots(plan.ask);
      return true;
    },
    [dispatch, newProjectTab, setManualSwap],
  );

  const saveAllGcode = useCallback(async () => {
    const s = stateRef.current;
    const ready = allSlices(s).flatMap((sl, i) => (sl.status === "done" && !sl.stale ? [{ plate: i, path: sl.result.gcodePath, pauses: pausesOf(sl) }] : []));
    if (ready.length === 0) return false;
    const dir = await open({ directory: true, title: t.plates.exportFolder });
    if (typeof dir !== "string") return false;
    const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
    const first =
      allPlates(s)
        .flat()[0]
        ?.name.replace(/\.(stl|3mf|obj|amf|svg|step|stp)$/i, "") ?? t.common.projectFile;
    for (const { plate, path, pauses } of ready) await api.saveGcode(`${dir}${sep}${first}-placa-${plate + 1}.${printExtension(s)}`, path, pauses, s.setup?.machine.name);
    for (const { path } of ready) notePrint(path, null);
    return true;
  }, []);

  const sliceAll = useCallback(async () => {
    const s = stateRef.current;
    if (!s.setup || allSlices(s).some((sl) => sl.status === "slicing")) return null;
    const { rows, ready } = projectTotals(s);
    if (rows.length === 0) return null;
    const todo = rows.filter((r) => r.status !== "ready").map((r) => r.plate);
    if (todo.length === 0) return { done: ready, total: rows.length };
    const id = toast.loading(t.plates.slicing(1, todo.length));
    let done = 0;
    for (const [n, plate] of todo.entries()) {
      toast.loading(t.plates.slicing(n + 1, todo.length), { id });
      // The open plate shows its own slicing animation; the others slice quietly.
      const at = performance.now();
      const cur = stateRef.current;
      dispatch(cur.plate === plate ? { type: "sliceStarted", at } : { type: "plateSliceStarted", plate, at });
      try {
        const result = await sliceObjects(withSetupOf(cur, plate), allPlates(cur)[plate] ?? [], colorsOf(allSlices(cur)[plate] ?? { status: "idle" }));
        if (stateRef.current.plate === plate) await endShow();
        dispatch({ type: "sliceDone", result, at });
        done += 1;
      } catch (err) {
        const error = asAppError(err);
        dispatch(error.code === "cancelled" ? { type: "sliceCancelled", at } : { type: "sliceFailed", error, at });
        if (error.code === "cancelled") {
          toast.dismiss(id);
          return null;
        }
      }
    }
    toast.dismiss(id);
    return { done: ready + done, total: rows.length };
  }, [dispatch]);

  const cancelSlice = useCallback(() => {
    pluginHost.cancel();
    void api.cancelSlice();
  }, []);

  const saveGcode = useCallback(async () => {
    const s = stateRef.current;
    const first = s.objects[0]?.name.replace(/\.(stl|3mf|obj|amf|svg|step|stp)$/i, "") ?? "placa";
    const ext = printExtension(s);
    const dest = await save({
      defaultPath: s.plates.length > 1 ? `${first}-placa-${s.plate + 1}.${ext}` : `${first}.${ext}`,
      filters: [s.setup?.machine.gcode3mf ? { name: "Bambu Lab", extensions: ["3mf"] } : { name: "G-code", extensions: ["gcode"] }],
    });
    if (!dest) return false;
    await api.saveGcode(dest, s.slice.status === "done" ? s.slice.result.gcodePath : undefined, pausesOf(s.slice), s.setup?.machine.name);
    if (s.slice.status === "done" && !s.slice.stale) notePrint(s.slice.result.gcodePath, null);
    return true;
  }, []);

  const openInBambuConnect = useCallback(async () => {
    const s = stateRef.current;
    if (!s.setup || s.slice.status !== "done") return;
    const name = jobName(s.objects.map((o) => o.name));
    const plate = s.plates.length > 1 ? `${name}-placa-${s.plate + 1}` : name;
    const { gcodePath, summary } = s.slice.result;
    await api.openInBambuConnect(plate, gcodePath, pausesOf(s.slice), s.setup.machine.name);
    notePrint(gcodePath, null);
    void expectHanded(s.setup.machine.model, {
      name: plate,
      gcode: gcodePath,
      colors: s.slots.map((slot) => slot.color),
      byHand: s.manualSwap,
      layers: summary.fileLayers ?? 0,
      seconds: summary.printSeconds,
      changes: summary.changes ?? [],
    });
  }, []);

  const setCost = useCallback((cost: CostInputs) => {
    localStorage.setItem(COST_KEY, JSON.stringify(cost));
    dispatch({ type: "setCost", cost });
    // The workshop is one: projects open in other tabs use the same prices.
    commitTabs(tabsRef.current.map((tab) => (tab.id === activeTabIdRef.current ? tab : { ...tab, state: reducer(tab.state, { type: "setCost", cost }) })));
  }, [commitTabs, dispatch]);

  const choosePrinter = useCallback(async (name: string, edited?: string) => {
    try {
      const s = await api.printerSetup(name);
      localStorage.setItem(PRINTER_KEY, name);
      dispatch({ type: "setupLoaded", setup: s, edited });
      // Projects open in other tabs keep a copy of the printer's profiles.
      commitTabs(
        tabsRef.current.map((tab) =>
          tab.id !== activeTabIdRef.current && tab.state.setup?.machine.name === name ? { ...tab, state: reducer(tab.state, { type: "setupLoaded", setup: s, edited }) } : tab,
        ),
      );
      setSetupError(null);
    } catch (err) {
      setSetupError(asAppError(err));
    }
  }, [commitTabs, dispatch]);
  useEffect(() => {
    choosePrinterRef.current = choosePrinter;
  }, [choosePrinter]);

  const profilesChanged = useCallback(
    async (printer?: string, edited?: string) => {
      const list = await api.listPrinters().catch(() => null);
      if (list) setPrinters(list);
      const current = printer ?? stateRef.current.setup?.machine.name;
      if (current && (!list || list.some((p) => p.name === current))) {
        await choosePrinter(current, edited);
        return;
      }
      // The printer in use was deleted: back to the default one.
      localStorage.removeItem(PRINTER_KEY);
      try {
        dispatch({ type: "setupLoaded", setup: await api.printerSetup() });
        setSetupError(null);
      } catch (err) {
        setSetupError(asAppError(err));
      }
    },
    [choosePrinter, dispatch],
  );

  const forgetRecent = useCallback((path: string) => setRecent(forgetFile(path)), []);

  const repairModel = useCallback(async (id: number): Promise<RepairReport | null> => {
    const obj = stateRef.current.objects.find((o) => o.id === id);
    if (!obj) return null;
    const { model, report } = await api.repairModel(id);
    const mesh = await fetchDisplayMesh(model);
    const fp = wholeFootprint({ ...model, volumes: obj.volumes }, obj.placement, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, obj.placement));
    dispatch({ type: "modelRepaired", id, model, footprint: fp });
    return report;
  }, [dispatch]);

  /** Closes the holes of every open mesh on the plate. Returns how many changed. */
  const repairOpenMeshes = useCallback(async () => {
    let repaired = 0;
    const brokenIds = stateRef.current.objects
      // A repaired mesh has other triangles, so painting would be lost: painted parts stay as they are.
      .filter((o) => !o.report.isWatertight && isEmptyPaint(o.paint))
      .map((o) => o.id);
    for (const id of brokenIds) {
      try {
        const rep = await repairModel(id);
        if (rep) repaired += 1;
      } catch {
        // Non-blocking: continue optimizing remaining parts even if one mesh fails repair.
      }
    }
    return repaired;
  }, [repairModel]);

  const guidePlan = useCallback(async (answers: Answers): Promise<GuidePlan | null> => {
    const repaired = await repairOpenMeshes();
    const s = stateRef.current;
    if (!s.setup || s.objects.length === 0) return null;
    // Two line widths: thinner walls need lines that change width.
    const limit = (s.setup.machine.nozzleDiameter || 0.4) * 2.1;
    const walls = await Promise.all(s.objects.map((o) => api.thinnestWall(o.id, limit).catch(() => null)));
    const latest = stateRef.current;
    if (!latest.setup) return null;
    const used = usedSlots(latest.objects, colorsOf(latest.slice));
    const names = new Set(used.map((slot) => latest.slots[slot - 1]?.filament));
    const { setup } = latest;
    const over = overAir(latest, ownAngle(setup, adviceValues(latest)));
    const plan = () => planGuide(answers, latest.objects, meshCache.getLight, setup, adviceValues(latest), {
      slotColors: latest.slots.map((x) => x.color),
      flush: latest.flush,
      colorChanges: colorsOf(latest.slice),
      falls: knownFalls(over),
      thinWalls: new Map(s.objects.flatMap((o, i) => (typeof walls[i] === "number" ? [[o.id, walls[i]] as [number, number]] : []))),
      filaments: setup.filaments.filter((f) => names.has(f.name)),
      spools: used.length,
      // Changing the spool of a part in several colours would lose them.
      loaded:
        used.length > 1
          ? []
          : latest.slots.flatMap((s, i) => {
              const filament = latest.setup!.filaments.find((f) => f.name === s.filament);
              return filament ? [{ slot: i + 1, filament }] : [];
            }),
      repaired,
      prints: helps("learn") ? allPrints() : [],
    });
    // Where the parts will stand comes first; then the engine says which of them would fall.
    await askSupportNeed(standing(latest.objects, plan().places), over);
    return plan();
  }, [repairOpenMeshes]);

  const guideSlice = useCallback((plan: GuidePlan, recipe: Recipe) => {
    const s = withRecipe(stateRef.current, { ...recipe, places: plan.places });
    return sliceObjects(s, s.objects, colorsOf(s.slice));
  }, []);

  const guideChoose = useCallback((plan: GuidePlan, recipe: Recipe, result: SliceResult) => {
    dispatch({ type: "useRecipe", process: recipe.process, values: recipe.values, tuning: recipe.tuning, places: plan.places, result });
    noteRecentSlice(stateRef.current, result);
    if (!helps("learn")) return;
    const s = stateRef.current;
    noteChoice(result.gcodePath, {
      name: jobName(s.objects.map((o) => o.name)),
      machine: s.setup?.machine.name ?? "",
      materials: [...plan.materials],
      purpose: plan.answers.purpose,
      taste: recipe.taste,
      lowAdhesion: plan.facts.lowAdhesion,
      learned: recipe.learned,
      printSeconds: result.summary.printSeconds,
    });
  }, [dispatch, noteRecentSlice]);

  const preparePerfect = useCallback(async (): Promise<PreparePerfectReport | null> => {
    const initial = stateRef.current;
    if (!initial.setup || initial.objects.length === 0) return null;
    const t0 = performance.now();
    // Yield one frame so the button spinner paints immediately before mesh analysis.
    await new Promise<void>((r) => window.setTimeout(r, 0));

    const repaired = await repairOpenMeshes();
    const latest = stateRef.current;
    if (!latest.setup || latest.objects.length === 0) return null;

    const currentVals = effectiveValues(latest);
    const { machine } = latest.setup;
    const over = overAir(latest);
    const planned = () => planPerfectPlate(latest.objects, meshCache.getLight, machine, currentVals, {
      slotColors: latest.slots.map((s) => s.color),
      flush: latest.flush,
      colorChanges: colorsOf(latest.slice),
      falls: knownFalls(over),
      gap: partGap(latest, 5),
    });
    await askSupportNeed([...latest.objects, ...standing(latest.objects, planned().places)], over);
    const plan = planned();

    // On automatic the engine already puts none where none is needed, also for the next part.
    const auto = currentVals.enable_support === true && currentVals.brixell_support_auto === true;
    const values = Object.fromEntries(Object.entries(plan.overrides).filter(([id, value]) => currentVals[id] !== value && !(auto && id === "enable_support")));
    dispatch({ type: "placeMany", places: plan.places, values });

    return { ...plan.report, repaired, durationMs: Math.round(performance.now() - t0) };
  }, [dispatch, repairOpenMeshes]);

  /** A part got another shape, as a new model: fetch it and put it where the old one was. */
  const meshChanged = useCallback(async (id: number, model: ModelInfo) => {
    const obj = stateRef.current.objects.find((o) => o.id === id);
    if (!obj) return;
    const mesh = await fetchDisplayMesh(model);
    const fp = wholeFootprint({ ...model, volumes: obj.volumes }, obj.placement, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, obj.placement));
    dispatch({ type: "modelRepaired", id, model, footprint: fp });
  }, [dispatch]);

  const simplifyModel = useCallback(
    async (id: number, share: number): Promise<[number, number] | null> => {
      const obj = stateRef.current.objects.find((o) => o.id === id);
      if (!obj) return null;
      const model = await api.simplifyModel(id, share);
      await meshChanged(id, model);
      return [obj.report.triangleCount, model.report.triangleCount];
    },
    [meshChanged],
  );

  const reloadModel = useCallback(
    async (id: number) => {
      const obj = stateRef.current.objects.find((o) => o.id === id);
      await withModelLoading({ label: t.plate.loadingModel, detail: obj ? fileBasename(obj.source) : undefined }, async () => {
        await meshChanged(id, await api.reloadModel(id));
      });
    },
    [meshChanged, withModelLoading],
  );

  const replaceModel = useCallback(
    async (id: number) => {
      const path = await open({ multiple: false, filters: MODEL_FILTER });
      if (typeof path !== "string") return false;
      await withModelLoading({ label: t.plate.loadingModel, detail: fileBasename(path) }, async () => {
        await meshChanged(id, await api.replaceModel(path));
      });
      return true;
    },
    [meshChanged, withModelLoading],
  );

  const scaleObjectToFit = useCallback((id: number) => {
    const s = stateRef.current;
    const obj = s.objects.find((o) => o.id === id);
    const mesh = obj && wholeMesh(obj, meshCache.getAny);
    if (!obj || !mesh || !s.setup) return;
    const basePlacement: Placement = { ...obj.placement, scale: 1 };
    const unscaledFp = footprint(mesh.positions, orientMatrix(obj.report, basePlacement));
    const factor = scaleToFit(unscaledFp, bedOf(s.setup.machine), s.setup.machine.maxHeight);
    const nextPlacement: Placement = {
      ...obj.placement,
      scale: factor,
      x: s.setup.machine.bedSize[0] / 2,
      y: s.setup.machine.bedSize[1] / 2,
    };
    const nextFp = footprint(mesh.positions, orientMatrix(obj.report, nextPlacement));
    dispatch({ type: "place", id, placement: nextPlacement, footprint: nextFp });
  }, [dispatch]);

  const applySuggestedProfile = useCallback((values: Record<string, SettingValue>, label?: string) => {
    const keys = Object.keys(values);
    if (keys.length === 0) return;
    dispatch({ type: "setOverrides", values });
    toast.success(label ?? `${keys.length} ajustes aplicados ao perfil`, {
      action: {
        label: t.toolbar.undo,
        onClick: () => dispatch({ type: "undo" }),
      },
    });
  }, [dispatch]);

  const importCatalogFiles = useCallback(
    async (items: CatalogImportItem[], options: CatalogImportOptions): Promise<boolean> => {
      const setup = stateRef.current.setup;
      if (!setup || items.length === 0) return false;
      if (!options.targetResolved) {
        const ok = await pickImportTarget(items.length, items.length === 1 ? items[0]?.origin?.title : undefined);
        if (!ok) return false;
      }
      let importedAny = false;
      let askAfter = (): void => {};
      await withModelLoading(
        {
          label: items.length > 1 ? t.plate.loadingModels(items.length) : t.plate.loadingModel,
          detail: items.length === 1 ? (items[0]?.origin?.title ?? fileBasename(items[0]!.path)) : undefined,
        },
        async () => {
          const yieldToUi = () => new Promise<void>((r) => window.setTimeout(r, 0));
          const OPEN_BATCH_SIZE = 4;
          const byPath = new Map(items.map((item) => [item.path, item]));
          const taken = stateRef.current.objects.map(boxOf);
          const allErrors: ContextValue["openErrors"] = [];
          const prepared: PlateObject[] = [];
          const opened: Pick<OpenResult, "models" | "details" | "filaments"> = { models: [], details: [], filaments: {} };
          let processed = 0;

          for (let start = 0; start < items.length; start += OPEN_BATCH_SIZE) {
            const batch = items.slice(start, start + OPEN_BATCH_SIZE);
            const result = await api.openModels(batch.map((item) => item.path));
            if (result.errors.length > 0) allErrors.push(...result.errors);
            const details = new Map(result.details.map((d) => [d.id, d]));
            Object.assign(opened.filaments, result.filaments);

            for (const rawModel of result.models) {
              processed += 1;
              if (items.length > 1) {
                setLoadingModel({
                  label: t.plate.loadingModels(items.length),
                  detail: `${processed} / ${items.length} · ${rawModel.name}`,
                });
              }
              let model = rawModel;
              if (options.repair && !model.report.isWatertight) {
                // A mesh that can't be repaired still goes on the plate as it came.
                const repaired = await api.repairModel(model.id).catch(() => null);
                if (repaired) {
                  void api.removeModel(rawModel.id);
                  model = repaired.model;
                }
              }
              const told = details.get(rawModel.id);
              opened.models.push(model);
              // Repairing renumbers the triangles, so the paint no longer fits them.
              if (told) opened.details.push(model === rawModel ? told : { ...told, id: model.id, paint: { support: [], seam: [], color: [], fuzzy: [] } });
              const mesh = await fetchDisplayMesh(model);
              const { volumes } = broughtBy(model, told, { of: () => 1, colors: false });
              await Promise.all((volumes ?? []).map(fetchDisplayMesh));
              const standsOn = (at: Placement) => wholeFootprint({ ...model, volumes }, at, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, at));
              const spec = byPath.get(model.source);

              let rotation: [number, number, number] = spec?.rotation ?? [0, 0, 0];
              if (!spec?.rotation && options.autoOrient) {
                const normal = bestBaseNormal(mesh.positions, mesh.indices);
                if (normal) rotation = layOnFace([0, 0, 0], normal);
              }

              let scale = spec?.scale ?? 1;
              const initialScale = scale;
              const probeFp = standsOn({ x: 0, y: 0, rotation, scale });
              if (options.autoFit) {
                const unscaledFp = scale === 1 ? probeFp : standsOn({ x: 0, y: 0, rotation, scale: 1 });
                const fit = scaleToFit(unscaledFp, bedOf(setup.machine), setup.machine.maxHeight);
                if (fit < scale) scale = fit;
              }

              const base: Placement = { x: 0, y: 0, rotation, scale };
              const fp = scale === initialScale ? probeFp : standsOn(base);
              const spot = findFreeSpot(fp, taken, bedOf(setup.machine), partGap(stateRef.current, 5));
              taken.push({ minX: spot.x + fp.minX, maxX: spot.x + fp.maxX, minY: spot.y + fp.minY, maxY: spot.y + fp.maxY });

              prepared.push({
                ...model,
                filament: 1,
                placement: { ...base, ...spot },
                footprint: fp,
                addedAt: performance.now(),
                origin: spec?.origin,
              });
              await yieldToUi();
            }
          }

          if (allErrors.length > 0) setOpenErrors(allErrors);
          if (prepared.length === 0) return;
          importedAny = true;
          const { brought, ask } = takeDetails(opened);
          askAfter = ask;
          prepared.forEach((o, i) => (prepared[i] = { ...o, ...brought(o) }));

          if (options.multiPlate) {
            const existing = allPlates(stateRef.current);
            const basePlates = existing.slice(0, -1);
            const activeCombined = [...(existing.at(-1) ?? []), ...prepared];
            const packed = arrangeAcrossPlates(activeCombined, bedOf(setup.machine), partGap(stateRef.current, 6));
            const byId = new Map(activeCombined.map((o) => [o.id, o]));
            const nextNewPlates: PlateObject[][] = [];
            for (const entry of packed) {
              while (nextNewPlates.length <= entry.plate) nextNewPlates.push([]);
              const obj = byId.get(entry.id);
              if (obj) nextNewPlates[entry.plate]!.push({ ...obj, placement: entry.placement });
            }
            dispatch({ type: "platesImported", plates: [...basePlates, ...nextNewPlates], plate: basePlates.length });
            return;
          }

          if (options.arrange) {
            const combined = [...stateRef.current.objects, ...prepared];
            const withAlt = combined.map((o) => {
              const flatZ = Math.abs(o.placement.rotation[0]) < 0.01 && Math.abs(o.placement.rotation[1]) < 0.01;
              return { ...o, footprint90: flatZ ? rotateFootprint90(o.footprint) : o.footprint, turns: turnsOf(o) };
            });
            const arranged = arrangeSmart(withAlt, bedOf(setup.machine), partGap(stateRef.current, 5));
            const byId = new Map(arranged.map((a) => [a.id, a]));
            const placed = combined.map((o) => {
              const hit = byId.get(o.id);
              return hit ? { ...o, placement: hit.placement, footprint: hit.footprint } : o;
            });
            const existingPlates = allPlates(stateRef.current);
            const nextPlates = existingPlates.map((p, idx) => (idx === stateRef.current.plate ? placed : p));
            dispatch({ type: "platesImported", plates: nextPlates, plate: stateRef.current.plate });
            return;
          }

          dispatch({ type: "objectsAdded", objects: prepared });
        },
      );
      if (importedAny) askAboutNewParts();
      askAfter();
      return importedAny;
    },
    [dispatch, pickImportTarget, takeDetails, withModelLoading],
  );

  const actions = useMemo<Actions>(
    () => ({
      openFiles,
      openLink,
      addPrimitive,
      addVolume,
      place,
      layOnFace: layFace,
      arrangeAll,
      duplicate,
      remove,
      clearPlate,
      cut,
      boolean,
      applyVolumes,
      split,
      splitToParts,
      addText,
      addPieces,
      addCalibration,
      fitToBed,
      fillPlate,
      convertUnits,
      newProject,
      confirmDiscard,
      slice,
      printOneByOne,
      setManualSwap,
      sliceAll,
      saveAllGcode,
      cancelSlice,
      saveGcode,
      openInBambuConnect,
      setCost,
      choosePrinter,
      profilesChanged,
      forgetRecent,
      undo,
      redo,
      duplicateMany,
      removeInstance,
      removeSelected,
      saveProject,
      exportPlate,
      autoOrient,
      pickImportTarget,
      importCatalogFiles,
      scaleObjectToFit,
      repairModel,
      simplifyModel,
      reloadModel,
      replaceModel,
      applySuggestedProfile,
      preparePerfect,
      guidePlan,
      guideSlice,
      guideChoose,
      newProjectTab,
      switchProjectTab,
      closeProjectTab,
    }),
    [
      openFiles,
      openLink,
      addPrimitive,
      addVolume,
      place,
      layFace,
      arrangeAll,
      duplicate,
      remove,
      clearPlate,
      cut,
      boolean,
      applyVolumes,
      split,
      splitToParts,
      addText,
      addPieces,
      addCalibration,
      fitToBed,
      fillPlate,
      convertUnits,
      newProject,
      confirmDiscard,
      slice,
      printOneByOne,
      setManualSwap,
      sliceAll,
      saveAllGcode,
      cancelSlice,
      saveGcode,
      openInBambuConnect,
      setCost,
      choosePrinter,
      profilesChanged,
      forgetRecent,
      undo,
      redo,
      duplicateMany,
      removeInstance,
      removeSelected,
      saveProject,
      exportPlate,
      autoOrient,
      pickImportTarget,
      importCatalogFiles,
      scaleObjectToFit,
      repairModel,
      simplifyModel,
      reloadModel,
      replaceModel,
      applySuggestedProfile,
      preparePerfect,
      guidePlan,
      guideSlice,
      guideChoose,
      newProjectTab,
      switchProjectTab,
      closeProjectTab,
    ],
  );

  const dismissOpenErrors = useCallback(() => setOpenErrors([]), []);

  // Plugins work on the same plate, with the same actions.
  useEffect(
    () =>
      pluginHost.attach({
        state: () => stateRef.current,
        dispatch,
        actions: { place, duplicate, remove, arrangeAll, slice },
        addMeshes: async (models, replace) => {
          const old = replace === undefined ? undefined : stateRef.current.objects.find((o) => o.id === replace);
          if (old) await replaceWithParts(old, models, 1, () => true);
          else await addModels(models);
        },
      }),
    [dispatch, place, duplicate, remove, arrangeAll, slice, replaceWithParts, addModels],
  );

  const value = useMemo<ContextValue>(
    () => ({
      state,
      dispatch,
      actions,
      unsaved,
      projectPath,
      projectTabs,
      activeProjectTabId: activeTabId,
      printers,
      recent,
      loadingModel,
      setupError,
      openErrors,
      dismissOpenErrors,
    }),
    [state, dispatch, actions, unsaved, projectPath, projectTabs, activeTabId, printers, recent, loadingModel, setupError, openErrors, dismissOpenErrors],
  );

  return <SlicerContext value={value}>{children}</SlicerContext>;
}
