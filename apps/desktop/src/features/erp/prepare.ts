import { startingCost, colorsOf, initialState, pausesOf, reducer, type SlicerState } from "../slicer/state";
import { api } from "../slicer/api";
import { meshCache } from "../slicer/meshCache";
import { nozzleOf, twoNozzles } from "../slicer/nozzles";
import { missingProfiles, projectAction, projectPlates } from "../slicer/projectPlates";
import { sliceObjects } from "../slicer/sliceObjects";
import type { AppError, MachineInfo, ModelInfo, SliceResult } from "../slicer/types";
import { isOtherModel } from "../printer/mapping";
import { erpApi, type Dispatch, type SharedPrinter } from "./api";

/** A project of the ERP, sliced away from the one on screen. */
export interface Prepared {
  result: SliceResult;
  machine: MachineInfo;
  /** Filament profile and color of each plate slot. */
  materials: string[];
  colors: string[];
  nozzles?: number[];
  pauses: number[];
  names: string[];
  knownModels: string[];
  /** Lets go of the parts; call it once the print went, or will not. */
  release: () => void;
}

/** Problems of the project itself: sending it again changes nothing. */
export type ProjectProblem = "erpNotProject" | "erpManyPlates" | "erpProfiles" | "erpOtherPrinter";

const problem = (code: ProjectProblem, detail = ""): AppError => ({ code, detail });

function letGo(models: ModelInfo[]) {
  for (const m of models) {
    void api.removeModel(m.id).catch(() => undefined);
    meshCache.delete(m.id);
  }
}

export async function prepare(job: Dispatch, printer: SharedPrinter, onSlicing: () => Promise<unknown>): Promise<Prepared> {
  const path = await erpApi.download(job.job_id);
  await onSlicing();
  const opened = await api.openProject(path);
  // A 3MF of another program says nothing about how to print it.
  if (!opened) throw problem("erpNotProject");
  const { app, models } = opened;
  try {
    const setup = await api.printerSetup(app.printer);
    const printers = await api.listPrinters();
    const knownModels = printers.map((p) => p.model);
    if (setup.machine.name !== app.printer) throw problem("erpProfiles", app.printer);
    if (isOtherModel(printer.model, setup.machine.model, knownModels)) throw problem("erpOtherPrinter", setup.machine.model);
    const gone = missingProfiles(app, setup);
    if (gone.length > 0) throw problem("erpProfiles", gone.join("\n"));
    const plates = await projectPlates(app, models);
    const full = plates.flatMap((p, i) => (p.some((o) => o.printable !== false) ? [i] : []));
    if (full.length > 1) throw problem("erpManyPlates");
    let s: SlicerState = reducer(initialState(startingCost()), { type: "setupLoaded", setup });
    s = reducer(s, projectAction(app, plates));
    const at = full[0] ?? 0;
    if (s.plate !== at) s = reducer(s, { type: "selectPlate", index: at });
    const result = await sliceObjects(s, s.objects, colorsOf(s.slice), true);
    return {
      result,
      machine: setup.machine,
      materials: s.slots.map((x) => x.filament),
      colors: s.slots.map((x) => x.color),
      nozzles: twoNozzles(setup.machine) ? s.slots.map((_, i) => nozzleOf(s, i)) : undefined,
      pauses: pausesOf(s.slice),
      names: s.objects.map((o) => o.name),
      knownModels,
      release: () => letGo(models),
    };
  } catch (e) {
    letGo(models);
    throw e;
  }
}
