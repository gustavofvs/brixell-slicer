import { orientMatrix, placementMatrix, volumeMatrix } from "./geometry";
import { Mat4 } from "./math3d";
import { isEmptyPaint } from "./paint";
import { slicedNumbers } from "./projectPlates";
import { allPlates, plateMarks, sharedSetup, type SlicerState } from "./state";
import type { PrinterSetup, ProjectFile } from "./types";

/** Everything of a project as it goes into a file: the parts in their places, and the rest. */
export function projectContent(s: SlicerState, setup: PrinterSetup): { objects: { id: number; matrix: number[] }[]; app: ProjectFile } {
  const every = allPlates(s).flatMap((objects, plate) => objects.map((o) => ({ o, plate })));
  // Other plates sit to the right of the first, as in Orca, so they don't overlap when opened there.
  const step = setup.machine.bedSize[0] * 1.2;
  const app: ProjectFile = {
    printer: setup.machine.name,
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
  return { objects: [...objects, ...volumeItems], app };
}
