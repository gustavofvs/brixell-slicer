import { invoke } from "@tauri-apps/api/core";
import { t } from "@/i18n";
import { getLocale } from "@/lib/locale";

/** Types mirrored from crates/bed-check and apps/desktop/src-tauri/src/bed_commands.rs. */
export type BedStatus = "clear" | "occupied" | "uncertain";

export type BedReason = "partFound" | "faintChange" | "tooDark" | "lightChanged" | "blindSpot" | "bedNotMoved" | "cameraMoved" | "missingPicture";

/** Part of the plate, in mm from its front left corner. */
export interface PlateArea {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface BedReport {
  status: BedStatus;
  reasons: BedReason[];
  area: PlateArea | null;
  bestPoseMm: number | null;
  /** `area` in the picture of that position. */
  outline: Corners | null;
  score: number;
  coverage: number;
  /** Ninths of the plate the camera doesn't see well: row from the front, column from the left. */
  unseen: [number, number][];
}

export type Corner = [number, number];
/** Front left, front right, back right, back left, as fractions of the picture. */
export type Corners = [Corner, Corner, Corner, Corner];

export interface PlateSetup {
  widthMm: number;
  depthMm: number;
  corners: Corners;
  markedAtMm: number;
  reversed: boolean;
}

export interface BedCalibration {
  positions: number[];
  setup: PlateSetup;
  frame: [number, number];
  proven: boolean;
  savedAt: number | null;
}

export type CalibrationResult =
  | { kind: "saved" }
  | { kind: "bedNotMoved" }
  | { kind: "badCorners" }
  | { kind: "badPictures" }
  | { kind: "notRepeatable"; reasons: BedReason[] };

/**
 * Who says the plate is empty: the person who looked, or the camera check. Printing
 * by itself, with nobody around, uses "unattended": it needs a calibration that has
 * already found a real part, and the app's Rust side refuses it otherwise.
 */
export type BedApproval = "person" | "camera" | "unattended";

/** Pictures of one position, RGBA, one after the other. */
export interface Burst {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export const bedApi = {
  calibration: (printerId: number) => invoke<BedCalibration | null>("bed_calibration", { printerId }),
  forget: (printerId: number) => invoke<void>("bed_forget_calibration", { printerId }),
  outlines: (setup: PlateSetup, positions: number[]) => invoke<(Corners | null)[]>("bed_outlines", { setup, positions }),
  /** Refused while the printer works. */
  start: (printerId: number) => invoke<string>("bed_start", { printerId }),
  addPictures: (session: string, positionMm: number, round: number, burst: Burst) =>
    invoke<void>("bed_add_pictures", burst.pixels, {
      headers: {
        "x-session": session,
        "x-position": String(positionMm),
        "x-round": String(round),
        "x-width": String(burst.width),
        "x-height": String(burst.height),
      },
    }),
  finish: (session: string, expectPart: boolean) => invoke<BedReport>("bed_finish", { session, expectPart }),
  saveCalibration: (session: string, setup: PlateSetup) => invoke<CalibrationResult>("bed_save_calibration", { session, setup }),
};

/** The camera saw nothing on the plate, but doesn't see all of it. */
export function isPartlyClear(report: BedReport): boolean {
  return report.status === "uncertain" && report.reasons.length === 1 && report.reasons[0] === "blindSpot";
}

/** "na frente, à direita" for each place to look at, or null when there are too many to list. */
export function unseenPlaces(report: BedReport): string | null {
  const words = t.printer.bed.area;
  if (report.unseen.length === 0 || report.unseen.length > 3) return null;
  return new Intl.ListFormat(getLocale()).format(report.unseen.map(([row, side]) => words.places[row]?.[side] ?? words.anywhere));
}

/** "na frente, à esquerda", as seen by someone standing in front of the printer. */
export function areaLabel(area: PlateArea | null, setup: Pick<PlateSetup, "widthMm" | "depthMm">): string {
  const words = t.printer.bed.area;
  if (!area || (area.width > setup.widthMm * 0.7 && area.depth > setup.depthMm * 0.7)) return words.anywhere;
  const third = (center: number, size: number) => (center < size / 3 ? 0 : center > (size * 2) / 3 ? 2 : 1);
  const side = third(area.x + area.width / 2, setup.widthMm);
  const row = third(area.y + area.depth / 2, setup.depthMm);
  return words.places[row]?.[side] ?? words.anywhere;
}
