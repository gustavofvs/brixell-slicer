import { describe, expect, it } from "vitest";
import { rampColor, valueRange } from "./colorModes";
import type { LayerPaths } from "./types";

function layer(speeds: number[], seconds: number[], travelSeconds = 0): LayerPaths {
  const n = speeds.length;
  const f = (v: number[]) => new Float32Array(v);
  return {
    z: 0.2,
    segments: new Float32Array(n * 4),
    features: new Uint8Array(n),
    tools: new Uint8Array(n),
    lines: new Uint32Array(n),
    seconds: f(seconds),
    travelSeconds,
    speeds: f(speeds),
    widths: f(speeds.map(() => 0.42)),
    heights: f(speeds.map(() => 0.2)),
    fans: f(speeds.map(() => 100)),
    temps: f(speeds.map(() => 210)),
    flows: f(speeds.map((s) => s * 0.084)),
  };
}

describe("preview color ramps", () => {
  it("spans the lowest and highest value", () => {
    expect(valueRange("speed", [layer([30, 200], [1, 1]), layer([60], [2])])).toEqual([30, 200]);
    expect(valueRange("layerTime", [layer([30, 200], [1, 1], 3), layer([60], [2])])).toEqual([2, 5]);
  });

  it("goes from blue at the low end to red at the high end", () => {
    const [r0, , b0] = rampColor(0, 0, 10);
    const [r1, , b1] = rampColor(10, 0, 10);
    expect(b0).toBeGreaterThan(r0);
    expect(r1).toBeGreaterThan(b1);
    // One value only: the middle of the ramp, not a divide by zero.
    expect(rampColor(5, 5, 5).every(Number.isFinite)).toBe(true);
  });
});
