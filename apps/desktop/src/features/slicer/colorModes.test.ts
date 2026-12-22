import { describe, expect, it } from "vitest";
import { rampColor, valueRange } from "./colorModes";
import { emptyLayer } from "./layerFixture";
import type { LayerPaths } from "./types";

function layer(speeds: number[], seconds: number[], travelSeconds = 0): LayerPaths {
  return {
    ...emptyLayer(speeds.length),
    seconds: new Float32Array(seconds),
    travelSeconds,
    speeds: new Uint16Array(speeds.map((s) => s * 10)),
    beads: new Uint16Array(speeds.flatMap((_, i) => [0, 0, 0, 0, 0, 420 + i, 200, 0])),
  };
}

describe("preview color ramps", () => {
  it("spans the lowest and highest value", () => {
    expect(valueRange("speed", [layer([30, 200], [1, 1]), layer([60], [2])])).toEqual([30, 200]);
    expect(valueRange("layerTime", [layer([30, 200], [1, 1], 3), layer([60], [2])])).toEqual([2, 5]);
  });

  it("leaves the stray widths out of the ramp", () => {
    const widths = Array.from({ length: 1000 }, (_, i) => (i === 0 ? 30 : i === 1 ? 2000 : 420 + (i % 11)));
    const beads = new Uint16Array(widths.flatMap((w) => [0, 0, 0, 0, 0, w, 200, 0]));
    const [lo, hi] = valueRange("width", [{ ...emptyLayer(widths.length), beads }]);
    expect(lo).toBeCloseTo(0.42);
    expect(hi).toBeCloseTo(0.43);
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
