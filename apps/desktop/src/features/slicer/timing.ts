import { FEATURES, type LayerPaths } from "./types";

const TRAVEL = FEATURES.indexOf("travel");

export interface PrintTimes {
  /** Seconds per feature index (FEATURES), travel included under "travel". */
  byFeature: number[];
  /** Seconds per layer. */
  byLayer: number[];
}

/**
 * Splits the slicer's total print time by line type and by layer. The G-code
 * gives each move's length and speed but not the printer's acceleration, so
 * the raw sums run short; scaling them to the slicer's own total keeps every
 * share right and makes the parts add up to the number shown.
 */
export function printTimes(layers: LayerPaths[], totalSeconds: number): PrintTimes {
  const byFeature = FEATURES.map(() => 0);
  const byLayer = layers.map((l) => {
    let sum = l.travelSeconds;
    byFeature[TRAVEL] = (byFeature[TRAVEL] ?? 0) + l.travelSeconds;
    for (let i = 0; i < l.seconds.length; i++) {
      const s = l.seconds[i] ?? 0;
      const f = l.features[i] ?? 0;
      byFeature[f] = (byFeature[f] ?? 0) + s;
      sum += s;
    }
    return sum;
  });
  const raw = byLayer.reduce((a, b) => a + b, 0);
  const scale = raw > 0 && totalSeconds > 0 ? totalSeconds / raw : 1;
  return { byFeature: byFeature.map((s) => s * scale), byLayer: byLayer.map((s) => s * scale) };
}
