import type { FilamentSwap } from "../../slicer/types";
import { loadPrintOptions, type PrinterDetail, type PrintOptions, type SlotMapping } from "../cloudApi";
import { keepColorPlan } from "../colorPlan";
import { keepPart } from "../livePart";
import { rgbCss } from "../mapping";
import { printerApi } from "../printerApi";
import type { BedApproval } from "../workbench/bedApi";

/** A sliced plate, with what following its print needs to know. */
export interface SlicedPlate {
  /** The last slice when undefined. */
  gcode?: string;
  /** Color of each plate slot. */
  colors: string[];
  /** Plate slots, used or not. */
  slots: number;
  seconds: number;
  layers: number;
  changes: Pick<FilamentSwap, "layer" | "to" | "seconds">[];
  /** Heights (mm) where it stops. */
  pauses: number[];
  machine?: string;
  /** The person swaps the spools. */
  byHand: boolean;
}

/** What the person wants before every print, without what this printer cannot do. */
export function optionsFor(detail: PrinterDetail, options: PrintOptions = loadPrintOptions()): PrintOptions {
  const can = detail.features;
  return {
    autoLeveling: options.autoLeveling && can.autoLeveling !== false,
    timelapse: options.timelapse && can.timelapse !== false,
    vibrationCompensation: options.vibrationCompensation && can.vibrationCompensation !== false,
    flowCalibration: options.flowCalibration && can.flowCalibration !== false,
  };
}

/** Sends a plate to a printer and keeps what the printer panel shows while it prints. */
export async function sendPlate(
  detail: PrinterDetail,
  plate: SlicedPlate,
  how: {
    name: string;
    mapping: SlotMapping[];
    bed: BedApproval;
    /** The printer's last job before this one. */
    jobBefore: number | null;
    options?: PrintOptions;
  },
): Promise<void> {
  const printerId = detail.printer.id;
  const { name, mapping, jobBefore } = how;
  await printerApi.sendPrint({
    printerId,
    gcode: plate.gcode,
    fileName: name,
    filaments: mapping.length,
    mapping,
    pauses: plate.pauses,
    machine: plate.machine,
    options: optionsFor(detail, how.options),
    bed: how.bed,
  });
  const fedBy = (i: number) => mapping.find((m) => m.filament === i);
  const slots = Array.from({ length: plate.slots }, (_, i) => i);
  void keepPart(printerId, plate.gcode, {
    name,
    jobBefore,
    colors: slots.map((i) => {
      const fed = fedBy(i);
      return fed ? rgbCss(fed.color) : (plate.colors[i] ?? "#9ca3af");
    }),
  });
  keepColorPlan(printerId, {
    name,
    jobBefore,
    byHand: plate.byHand,
    layers: plate.layers,
    seconds: plate.seconds,
    changes: plate.changes.map(({ layer, to, seconds }) => ({ layer, to, seconds })),
    colors: Object.fromEntries(
      slots.map((i) => {
        const fed = fedBy(i);
        return [i + 1, { color: fed ? rgbCss(fed.color) : (plate.colors[i] ?? "transparent"), slot: fed?.slot ?? null }];
      }),
    ),
  });
}
