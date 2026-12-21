import type { LayerPaths } from "./types";

/** What the preview colors by: a line type, a filament, or a measured value on a color ramp (Orca's "Color scheme"). */
export type ColorBy = "feature" | "filament" | GradientMode;
export type GradientMode = "speed" | "height" | "width" | "fan" | "temp" | "flow" | "layerTime";

export const GRADIENT_MODES: GradientMode[] = ["speed", "height", "width", "fan", "temp", "flow", "layerTime"];

export function isGradient(by: ColorBy): by is GradientMode {
  return by !== "feature" && by !== "filament";
}

/** Unit and decimals shown on the legend of each ramp. */
export const GRADIENT_UNITS: Record<GradientMode, { unit: string; digits: number }> = {
  speed: { unit: "mm/s", digits: 0 },
  height: { unit: "mm", digits: 2 },
  width: { unit: "mm", digits: 2 },
  fan: { unit: "%", digits: 0 },
  temp: { unit: "°C", digits: 0 },
  flow: { unit: "mm³/s", digits: 1 },
  layerTime: { unit: "s", digits: 1 },
};

/** Seconds each layer takes, moves and travel together. */
export function layerSeconds(layer: LayerPaths): number {
  let s = layer.travelSeconds;
  for (const v of layer.seconds) s += v;
  return s;
}

/** The value of segment `i` of `layer` for a ramp mode. */
export function valueOf(mode: GradientMode, layer: LayerPaths, i: number, layerTime: number): number {
  switch (mode) {
    case "speed":
      return layer.speeds[i] ?? 0;
    case "height":
      return layer.heights[i] ?? 0;
    case "width":
      return layer.widths[i] ?? 0;
    case "fan":
      return layer.fans[i] ?? 0;
    case "temp":
      return layer.temps[i] ?? 0;
    case "flow":
      return layer.flows[i] ?? 0;
    case "layerTime":
      return layerTime;
  }
}

/**
 * Lowest and highest value over every segment. Widths and flows are
 * trimmed to the 1st–99th percentile: a few tiny gap-fill moves would
 * otherwise squeeze every other color into one end of the ramp.
 */
export function valueRange(mode: GradientMode, layers: LayerPaths[]): [number, number] {
  const trim = mode === "width" || mode === "flow";
  if (!trim) {
    let lo = Infinity;
    let hi = -Infinity;
    let found = false;
    for (const layer of layers) {
      const len = layer.features.length;
      if (len === 0) continue;
      if (mode === "layerTime") {
        const time = layerSeconds(layer);
        if (time < lo) lo = time;
        if (time > hi) hi = time;
        found = true;
        continue;
      }
      for (let i = 0; i < len; i++) {
        const v = valueOf(mode, layer, i, 0);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
        found = true;
      }
    }
    return found ? [lo, hi] : [0, 0];
  }

  let total = 0;
  for (const layer of layers) total += layer.features.length;
  if (total === 0) return [0, 0];
  // Subsample huge prints into a typed array to avoid multi-MB JS sort overhead.
  const MAX_SAMPLES = 100_000;
  const stride = total > MAX_SAMPLES ? Math.ceil(total / MAX_SAMPLES) : 1;
  const capacity = Math.ceil(total / stride);
  const values = new Float32Array(capacity);
  let k = 0;
  let seen = 0;
  for (const layer of layers) {
    const len = layer.features.length;
    for (let i = 0; i < len; i++) {
      if (seen % stride === 0 && k < capacity) {
        values[k++] = valueOf(mode, layer, i, 0);
      }
      seen++;
    }
  }
  const sample = k === values.length ? values : values.subarray(0, k);
  sample.sort();
  const lo = sample[Math.floor(sample.length * 0.01)]!;
  const hi = sample[Math.max(0, Math.ceil(sample.length * 0.99) - 1)]!;
  return [lo, hi];
}

/** Blue → cyan → green → yellow → red, like Orca's ramp. */
const RAMP: [number, number, number][] = [
  [0.16, 0.3, 0.85],
  [0.1, 0.7, 0.85],
  [0.2, 0.75, 0.3],
  [0.95, 0.85, 0.15],
  [0.9, 0.2, 0.15],
];

/** Color of `value` on the ramp between lo and hi, as r, g, b in 0..1. */
export function rampColor(value: number, lo: number, hi: number): [number, number, number] {
  const t = hi > lo ? Math.min(Math.max((value - lo) / (hi - lo), 0), 1) : 0.5;
  const x = t * (RAMP.length - 1);
  const i = Math.min(Math.floor(x), RAMP.length - 2);
  const f = x - i;
  const a = RAMP[i]!;
  const b = RAMP[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** The ramp as a CSS gradient, for the legend. */
export const RAMP_CSS = `linear-gradient(to right, ${RAMP.map(([r, g, b]) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`).join(", ")})`;
