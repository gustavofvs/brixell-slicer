import { open } from "@tauri-apps/plugin-dialog";
import { createContext, use, useCallback, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { inDesktopApp } from "../../lib/tauri";
import { api, asAppError } from "./api";
import { findFreeSpot, footprint, orientMatrix, placementMatrix, type Placement } from "./geometry";
import { meshCache } from "./meshCache";
import {
  changedOverrides,
  DEFAULT_COST,
  initialState,
  reducer,
  usedSlotCount,
  type Action,
  type PlateObject,
  type SlicerState,
} from "./state";
import type { AppError, CostInputs, ModelInfo, PrinterSetup } from "./types";

const COST_KEY = "brixell.cost";
const SLICER_PATH_KEY = "brixell.slicerPath";

function loadCost(): CostInputs {
  try {
    const raw = localStorage.getItem(COST_KEY);
    return raw ? { ...DEFAULT_COST, ...(JSON.parse(raw) as Partial<CostInputs>) } : DEFAULT_COST;
  } catch {
    return DEFAULT_COST;
  }
}

export function getSlicerPath(): string | null {
  return localStorage.getItem(SLICER_PATH_KEY);
}

export function setSlicerPath(path: string | null) {
  if (path) localStorage.setItem(SLICER_PATH_KEY, path);
  else localStorage.removeItem(SLICER_PATH_KEY);
}

interface Actions {
  openFiles: (paths?: string[]) => Promise<void>;
  place: (id: number, placement: Placement) => void;
  duplicate: (id: number) => Promise<void>;
  remove: (id: number) => void;
  slice: () => Promise<void>;
  cancelSlice: () => void;
  setCost: (cost: CostInputs) => void;
}

interface ContextValue {
  state: SlicerState;
  dispatch: (action: Action) => void;
  actions: Actions;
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

/** `setup` is only for tests and previews; the app loads it from Rust. */
export function SlicerProvider({ children, setup }: { children: ReactNode; setup?: PrinterSetup }) {
  const [state, dispatch] = useReducer(reducer, setup, (preloaded) => {
    const start = initialState(loadCost());
    return preloaded ? reducer(start, { type: "setupLoaded", setup: preloaded }) : start;
  });
  const [errors, setErrors] = useReducer(
    (_: { setup: AppError | null; open: ContextValue["openErrors"] }, next: { setup: AppError | null; open: ContextValue["openErrors"] }) => next,
    { setup: null, open: [] },
  );
  // Latest state for async callbacks without re-creating them.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  useEffect(() => {
    if (!inDesktopApp()) return;
    api
      .printerSetup()
      .then((setup) => dispatch({ type: "setupLoaded", setup }))
      .catch((err) => setErrors({ setup: asAppError(err), open: [] }));
  }, []);

  const addModels = useCallback(async (models: ModelInfo[], filament = 1) => {
    const setup = stateRef.current.setup;
    if (!setup) return;
    const taken = stateRef.current.objects.map((o) => ({
      minX: o.placement.x + o.footprint.minX,
      maxX: o.placement.x + o.footprint.maxX,
      minY: o.placement.y + o.footprint.minY,
      maxY: o.placement.y + o.footprint.maxY,
    }));
    const added: PlateObject[] = [];
    for (const model of models) {
      const mesh = await api.mesh(model.id);
      meshCache.set(model.id, mesh);
      const base: Placement = { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 };
      const fp = footprint(mesh.positions, orientMatrix(model.report, base));
      const spot = findFreeSpot(fp, taken, setup.machine.bedSize);
      taken.push({ minX: spot.x + fp.minX, maxX: spot.x + fp.maxX, minY: spot.y + fp.minY, maxY: spot.y + fp.maxY });
      added.push({ ...model, filament, placement: { ...base, ...spot }, footprint: fp });
    }
    dispatch({ type: "objectsAdded", objects: added });
  }, []);

  const openFiles = useCallback(
    async (paths?: string[]) => {
      let files = paths;
      if (!files) {
        const picked = await open({
          multiple: true,
          filters: [{ name: "STL, 3MF", extensions: ["stl", "3mf", "STL", "3MF"] }],
        });
        if (!picked) return;
        files = Array.isArray(picked) ? picked : [picked];
      }
      try {
        const result = await api.openModels(files);
        setErrors({ setup: null, open: result.errors });
        await addModels(result.models);
      } catch (err) {
        setErrors({ setup: null, open: files.map((path) => ({ path, error: asAppError(err) })) });
      }
    },
    [addModels],
  );

  const place = useCallback((id: number, placement: Placement) => {
    const object = stateRef.current.objects.find((o) => o.id === id);
    const mesh = meshCache.get(id);
    if (!object || !mesh) return;
    const sameOrientation =
      object.placement.scale === placement.scale &&
      object.placement.rotation.every((r, i) => r === placement.rotation[i]);
    // Moving keeps the footprint; turning or resizing needs a new one.
    const fp = sameOrientation ? object.footprint : footprint(mesh.positions, orientMatrix(object.report, placement));
    dispatch({ type: "place", id, placement, footprint: fp });
  }, []);

  const duplicate = useCallback(
    async (id: number) => {
      const object = stateRef.current.objects.find((o) => o.id === id);
      if (!object) return;
      const result = await api.openModels([object.source]);
      // A 3MF may hold several objects; keep the one with the same name.
      const copy = result.models.find((m) => m.name === object.name) ?? result.models[0];
      for (const extra of result.models) if (extra !== copy) void api.removeModel(extra.id);
      if (copy) await addModels([copy], object.filament);
    },
    [addModels],
  );

  const remove = useCallback((id: number) => {
    dispatch({ type: "remove", id });
    meshCache.delete(id);
    void api.removeModel(id);
  }, []);

  const slice = useCallback(async () => {
    const s = stateRef.current;
    if (!s.setup || s.objects.length === 0) return;
    const slots = usedSlotCount(s.objects);
    dispatch({ type: "sliceStarted" });
    try {
      const result = await api.slice(
        {
          machine: s.setup.machine.name,
          process: s.process,
          overrides: changedOverrides(s),
          filaments: s.slots.slice(0, slots).map((slot) => slot.filament),
          objects: s.objects.map((o) => ({
            id: o.id,
            filament: o.filament,
            matrix: placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint).toArray(),
          })),
          cost: { ...s.cost, pricePerKg: s.cost.pricePerKg.slice(0, slots) },
        },
        getSlicerPath(),
      );
      dispatch({ type: "sliceDone", result });
    } catch (err) {
      const error = asAppError(err);
      if (error.code === "cancelled") dispatch({ type: "sliceCancelled" });
      else dispatch({ type: "sliceFailed", error });
    }
  }, []);

  const cancelSlice = useCallback(() => void api.cancelSlice(), []);

  const setCost = useCallback((cost: CostInputs) => {
    localStorage.setItem(COST_KEY, JSON.stringify(cost));
    dispatch({ type: "setCost", cost });
  }, []);

  const value = useMemo<ContextValue>(
    () => ({
      state,
      dispatch,
      actions: { openFiles, place, duplicate, remove, slice, cancelSlice, setCost },
      setupError: errors.setup,
      openErrors: errors.open,
      dismissOpenErrors: () => setErrors({ setup: errors.setup, open: [] }),
    }),
    [state, errors, openFiles, place, duplicate, remove, slice, cancelSlice, setCost],
  );

  return <SlicerContext value={value}>{children}</SlicerContext>;
}
