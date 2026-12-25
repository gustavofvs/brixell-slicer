import { formatPlain } from "@/lib/format";
import { t } from "@/i18n";
import type { CalibrationKind } from "./calibration";

/** Decimals a value of each test is shown with. */
export const CALIBRATION_DIGITS: Record<CalibrationKind, number> = { temperature: 0, flow: 1, pressureAdvance: 3, retraction: 2, maxSpeed: 1 };

const withUnit = (text: string, unit: string) => (unit === "%" ? `${text}%` : unit ? `${text} ${unit}` : text);

/** A value of the test's sweep: "210 °C", "+3%". */
export function calibrationValueText(kind: CalibrationKind, value: number): string {
  const text = formatPlain(value, CALIBRATION_DIGITS[kind]);
  return withUnit(kind === "flow" && value > 0 ? `+${text}` : text, t.calibration.units[kind]);
}

/** A value as the profile keeps it: a flow of 0.95 is 95%. */
export function profileValueText(kind: CalibrationKind, value: number): string {
  return kind === "flow" ? `${formatPlain(value * 100, 1)}%` : calibrationValueText(kind, value);
}
