import { materialOf } from "../printer/mapping";
import { api } from "./api";
import { attachTo, footprint, orientMatrix, type Placement } from "./geometry";
import { DENSE_TRIANGLES, meshCache } from "./meshCache";
import { allPlates, allSlices, VOLUME_KINDS, type Action, type SlicerState, type ObjectVolume, type PlateObject, type VolumeKind } from "./state";
import type { ModelInfo, PrinterSetup, ProjectFile, SlicedNumbers } from "./types";
import { wholeFootprint } from "./volumes";

/** Dense parts come as a light copy first, so they show up at once; the plate then loads the whole mesh (see PlateMesh). */
export async function fetchDisplayMesh(model: ModelInfo) {
  if (model.report.triangleCount > DENSE_TRIANGLES && api.meshLod) {
    const lod = await api.meshLod(model.id).catch(() => null);
    if (lod) {
      meshCache.setLod(model.id, lod);
      return lod;
    }
  }
  const mesh = await api.mesh(model.id);
  meshCache.set(model.id, mesh);
  return mesh;
}

/** The plates of a saved project, with its parts as they were. Needs the meshes for the room each part takes. */
export async function projectPlates(app: ProjectFile, models: ModelInfo[]): Promise<PlateObject[][]> {
  const plates: PlateObject[][] = [[]];
  // Models after the parts are their attached volumes (older files have none).
  const volumeItems = new Set(app.objects.flatMap((o) => (o.volumes ?? []).map((v) => v.item)));
  for (const [i, model] of models.entries()) {
    if (volumeItems.has(i)) continue;
    const saved = app.objects[i];
    const mesh = await fetchDisplayMesh(model);
    const placement: Placement = saved?.placement ?? { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 };
    const volumes: ObjectVolume[] = [];
    for (const v of saved?.volumes ?? []) {
      const vm = models[v.item];
      if (!vm || !VOLUME_KINDS.includes(v.kind as VolumeKind)) continue;
      await fetchDisplayMesh(vm);
      const { offset, rotation, scale } = v;
      // Files from before 0.3.2 have them straight on the plate, however the part was turned.
      const spot = v.onPart ? { offset, rotation, scale } : attachTo(placement, { offset, rotation, scale });
      volumes.push({ ...vm, kind: v.kind as VolumeKind, ...spot, settings: v.settings ?? {}, ...(v.filament ? { filament: v.filament } : {}) });
    }
    const plate = Math.max(0, Math.floor(saved?.plate ?? 0));
    while (plates.length <= plate) plates.push([]);
    plates[plate]!.push({
      ...model,
      filament: saved?.filament ?? 1,
      placement,
      footprint: wholeFootprint({ ...model, volumes }, placement, meshCache.getAny) ?? footprint(mesh.positions, orientMatrix(model.report, placement)),
      addedAt: performance.now(),
      origin: saved?.origin,
      ...(saved?.printable === false ? { printable: false } : {}),
      ...(saved?.settings ? { settings: saved.settings } : {}),
      ...(saved?.ranges ? { ranges: saved.ranges } : {}),
      ...(saved?.layerHeights ? { layerHeights: saved.layerHeights } : {}),
      ...(saved?.paint ? { paint: saved.paint } : {}),
      ...(saved?.brimEars ? { brimEars: saved.brimEars } : {}),
      ...(saved?.calibration ? { calibration: saved.calibration } : {}),
      ...(volumes.length > 0 ? { volumes } : {}),
    });
  }
  // Plates left empty have nothing in the file but their place.
  while (plates.length < (app.plates?.length ?? 0)) plates.push([]);
  return plates;
}

/** Filament and quality profiles of a project that this computer does not have. */
export function missingProfiles(app: ProjectFile, setup: PrinterSetup): string[] {
  const gone = [...new Set((app.slots ?? []).map((s) => s.filament))].filter((name) => setup.filaments.length > 0 && !setup.filaments.some((f) => f.name === name));
  const processes = new Set([app.process, ...(app.plates ?? []).map((p) => p.setup?.process)]);
  for (const name of processes) if (name && !setup.processes.some((p) => p.name === name)) gone.push(name);
  return gone;
}

export function projectAction(app: ProjectFile, plates: PlateObject[][]): Action {
  const slots = (app.slots ?? []).map((slot) => ({ ...slot, name: undefined }));
  return { type: "projectLoaded", plates, marks: app.plates, process: app.process, overrides: app.overrides ?? {}, slots, tuning: app.tuning, flush: app.flush };
}

/** Time and filament of the whole project; nothing when a plate changed after it was sliced. */
export function slicedNumbers(s: Pick<SlicerState, "objects" | "plates" | "plate" | "slice" | "plateSlices" | "slots">): SlicedNumbers | undefined {
  const slices = allSlices(s);
  const out: SlicedNumbers = { seconds: 0, filaments: [] };
  for (const [i, plate] of allPlates(s).entries()) {
    if (!plate.some((o) => o.printable !== false)) continue;
    const slice = slices[i];
    if (slice?.status !== "done" || slice.stale) return undefined;
    const { printSeconds, gramsPerFilament } = slice.result.summary;
    out.seconds += Math.round(printSeconds);
    for (const [slot, grams] of gramsPerFilament.entries()) {
      const fed = s.slots[slot];
      if (!fed || !(grams > 0)) continue;
      const one = { material: materialOf(fed.filament), color: fed.color };
      const same = out.filaments.find((f) => f.material === one.material && f.color === one.color);
      if (same) same.grams += grams;
      else out.filaments.push({ ...one, grams });
    }
  }
  if (out.seconds === 0) return undefined;
  for (const f of out.filaments) f.grams = Math.round(f.grams * 100) / 100;
  return out;
}
