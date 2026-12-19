import { describe, expect, it } from "vitest";
import { printTimes } from "./timing";
import { FEATURES, type LayerPaths } from "./types";

const layer = (features: number[], seconds: number[], travelSeconds: number): LayerPaths => ({
  z: 0.2,
  segments: new Float32Array(features.length * 4),
  features: new Uint8Array(features),
  tools: new Uint8Array(features.length),
  lines: new Uint32Array(features.length),
  seconds: new Float32Array(seconds),
  travelSeconds,
  speeds: new Float32Array(features.length),
  widths: new Float32Array(features.length),
  heights: new Float32Array(features.length),
  fans: new Float32Array(features.length),
  temps: new Float32Array(features.length),
  flows: new Float32Array(features.length),
});

describe("print time split", () => {
  it("splits the slicer total by line type and layer, keeping the shares", () => {
    const layers = [layer([0, 3], [10, 20], 10), layer([0], [40], 20)];
    // Raw 100 s; the slicer says 200 s, so everything doubles.
    const times = printTimes(layers, 200);
    expect(times.byLayer).toEqual([80, 120]);
    expect(times.byFeature[0]).toBeCloseTo(100);
    expect(times.byFeature[3]).toBeCloseTo(40);
    expect(times.byFeature[FEATURES.indexOf("travel")]).toBeCloseTo(60);
  });

  it("keeps raw sums when there is no total", () => {
    expect(printTimes([layer([1], [5], 1)], 0).byLayer).toEqual([6]);
    expect(printTimes([], 100).byLayer).toEqual([]);
  });
});
