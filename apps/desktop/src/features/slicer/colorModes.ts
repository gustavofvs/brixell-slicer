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

/** What one step of each stored ramp value is worth, in the units shown on the legend. */
export const RAMP_STEP: Record<Exclude<GradientMode, "layerTime">, number> = {
  speed: 0.1,
  height: 0.001,
  width: 0.001,
  fan: 0.01,
  temp: 0.1,
  flow: 0.01,
};

/** Where the ramp values of a layer are: the array, the first index and the distance between moves. */
export function rampSource(mode: Exclude<GradientMode, "layerTime">, layer: LayerPaths): [Uint16Array, number, number] {
  switch (mode) {
    case "speed":
      return [layer.speeds, 0, 1];
    case "height":
      return [layer.beads, 6, 8];
    case "width":
      return [layer.beads, 5, 8];
    case "fan":
      return [layer.fans, 0, 1];
    case "temp":
      return [layer.temps, 0, 1];
    case "flow":
      return [layer.flows, 0, 1];
  }
}

/**
 * Lowest and highest value over every segment. Widths and flows are
 * trimmed to the 1st–99th percentile: a few tiny gap-fill moves would
 * otherwise squeeze every other color into one end of the ramp.
 */
export function valueRange(mode: GradientMode, layers: LayerPaths[]): [number, number] {
  if (mode === "layerTime") {
    const times = layers.filter((l) => l.features.length > 0).map(layerSeconds);
    return times.length === 0 ? [0, 0] : [times.reduce((a, b) => Math.min(a, b)), times.reduce((a, b) => Math.max(a, b))];
  }
  // The stored values are 16-bit, so counting them is exact and needs no sorting.
  const counts = new Uint32Array(65536);
  let total = 0;
  for (const layer of layers) {
    const [values, offset, stride] = rampSource(mode, layer);
    for (let i = offset; i < values.length; i += stride) counts[values[i]!]!++;
    total += layer.features.length;
  }
  if (total === 0) return [0, 0];
  const trim = mode === "width" || mode === "flow" ? 0.01 : 0;
  const at = (rank: number) => {
    let seen = 0;
    for (let v = 0; v < counts.length; v++) {
      seen += counts[v]!;
      if (seen > rank) return v * RAMP_STEP[mode];
    }
    return 0;
  };
  return [at(Math.floor(total * trim)), at(Math.max(0, Math.ceil(total * (1 - trim)) - 1))];
}

/** Blue → cyan → green → yellow → red, like Orca's ramp. */
export const RAMP: [number, number, number][] = [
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
