import { noteCalibration, noteSliced } from "../learn/prints";
import { pluginHost } from "../plugins/runtime/host";
import { jobName } from "../printer/mapping";
import { api } from "./api";
import { calibrationOverrides, plateCalibration } from "./calibration";
import { earsOnPlate } from "./ears/ears";
import { flushRequest } from "./flush";
import { bedOf, orientMatrix, partsOnPlate, placementMatrix, volumeMatrix } from "./geometry";
import { machineFor, nozzleOf, twoNozzles } from "./nozzles";
import { finePieces, isEmptyPaint, type ObjectPaint } from "./paint";
import { changedOverrides, slotCount, type ColorChange, type PlateObject, type SlicerState, volumeSlot } from "./state";
import type { AppError } from "./types";

export const SLICER_PATH_KEY = "brixell.slicerPath";

function hasExtras(o: PlateObject): boolean {
  return (
    Object.keys(o.settings ?? {}).length > 0 ||
    (o.ranges?.length ?? 0) > 0 ||
    (o.volumes?.length ?? 0) > 0 ||
    (o.layerHeights?.length ?? 0) > 0 ||
    !isEmptyPaint(o.paint) ||
    earsOnPlate(o).length > 0
  );
}

/** A part's own settings, height ranges and volumes as the slicer takes them. */
function extrasRequest(o: PlateObject) {
  const brimEars = earsOnPlate(o);
  return {
    settings: o.settings ?? {},
    ranges: (o.ranges ?? []).map((r) => ({ fromZ: r.from, toZ: r.to, settings: r.settings })),
    volumes: (o.volumes ?? []).map((v) => ({ id: v.id, kind: v.kind, matrix: volumeMatrix(o, v).toArray(), settings: v.settings, filament: volumeSlot(v) ?? 0 })),
    layerHeights: o.layerHeights ?? [],
    ...(isEmptyPaint(o.paint) || !o.paint ? {} : { paint: paintRequest(o.paint) }),
    ...(brimEars.length > 0 ? { brimEars } : {}),
  };
}

/** Paint as the slicer takes it: partial paint flattened into pieces. */
function paintRequest(p: ObjectPaint) {
  return {
    supportEnforce: p.supportEnforce,
    supportBlock: p.supportBlock,
    seamEnforce: p.seamEnforce,
    seamBlock: p.seamBlock,
    ...(p.fuzzy?.length ? { fuzzy: p.fuzzy } : {}),
    colors: p.colors,
    pieces: finePieces(p),
  };
}

function flushFor(s: SlicerState, count: number) {
  return flushRequest(
    s.flush,
    s.slots.map((x) => x.color),
    count,
  );
}

/**
 * Sends the parts to the slicer with the settings in `s`. `quiet`: sliced behind what is on
 * screen, out of its progress, its preview and its Cancel.
 */
export async function sliceObjects(s: SlicerState, all: PlateObject[], colors: ColorChange[], quiet = false) {
  if (!s.setup) throw new Error("no printer");
  // Parts marked not printable stay on the plate but out of the G-code, and so
  // do parts off the plate or too tall: only what fits gets sliced.
  const machine = machineFor(s, all, colors);
  const { inside: objects } = partsOnPlate(
    all.filter((o) => o.printable !== false),
    bedOf(machine),
    machine.maxHeight,
  );
  if (objects.length === 0) throw { code: "emptyPlate", detail: "" } satisfies AppError;
  const calibration = plateCalibration(objects);
  // Plugins and some project settings would turn a calibration test into another print.
  const plugins = calibration ? {} : await pluginHost.beforeSlice(s, objects);
  const redraws = pluginHost.redraws();
  const slots = slotCount(s, objects, colors);
  const overrides = calibration ? calibrationOverrides(changedOverrides(s)) : changedOverrides(s);
  const result = await api.slice(
    {
      machine: s.setup.machine.name,
      process: s.process,
      overrides: { ...overrides, ...plugins },
      filaments: s.slots.slice(0, slots).map((slot) => slot.filament),
      ...(twoNozzles(machine) ? { nozzles: s.slots.slice(0, slots).map((_, i) => nozzleOf(s, i)) } : {}),
      // A calibration print is for finding these values: it starts from the profile.
      ...(calibration ? {} : { tuning: s.slots.slice(0, slots).map((slot) => s.tuning[slot.filament] ?? {}) }),
      colors: s.slots.slice(0, slots).map((slot) => slot.color),
      objects: objects.map((o) => ({
        id: o.id,
        filament: o.filament,
        matrix: placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint).toArray(),
        ...(hasExtras(o) ? { extras: extrasRequest(o) } : {}),
      })),
      cost: { ...s.cost, pricePerKg: Array.from({ length: slots }, (_, i) => s.cost.pricePerKg[i] ?? s.cost.pricePerKg[0] ?? 100) },
      colorChanges: colors.map((c) => [c.z, c.slot] as [number, number]),
      ...(s.manualSwap ? { manualChanges: true } : {}),
      ...(calibration ? { calibration } : {}),
      ...(flushFor(s, slots) ? { flush: flushFor(s, slots) } : {}),
    },
    localStorage.getItem(SLICER_PATH_KEY),
    quiet,
  );
  const run = objects.find((o) => o.calibration?.run)?.calibration?.run;
  if (run) {
    noteCalibration(result.gcodePath, run, { name: jobName(objects.map((o) => o.name)), machine: s.setup.machine.name, printSeconds: result.summary.printSeconds });
    return result;
  }
  // With something a plugin changed, how it comes out says little about the preset.
  if (Object.keys(plugins).length === 0 && !redraws) {
    const filaments = [...new Set(objects.map((o) => s.slots[o.filament - 1]?.filament).filter((f) => f !== undefined))];
    noteSliced(
      result.gcodePath,
      {
        name: jobName(objects.map((o) => o.name)),
        machine: s.setup.machine.name,
        materials: [...new Set(filaments.flatMap((f) => s.setup!.filaments.find((x) => x.name === f)?.material ?? []))],
        printSeconds: result.summary.printSeconds,
      },
      { machine: s.setup.machine.name, process: s.process, overrides, filament: filaments[0] ?? null, tuning: s.tuning[filaments[0] ?? ""] },
      s.level === "advanced" || s.setup.processes.some((p) => p.name === s.process && p.user),
    );
  }
  return result;
}
