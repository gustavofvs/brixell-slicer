import { describe, expect, it } from "vitest";
import { emptyLayer } from "../layerFixture";
import { FEATURES, type PreviewPaths } from "../types";
import { lightMoves } from "./beads";

const f = (name: (typeof FEATURES)[number]) => FEATURES.indexOf(name);

/** Two layers; each bead carries its own number, so the copies can be followed. */
function paths(): PreviewPaths {
  const kinds = [f("outerWall"), f("innerWall"), f("sparseInfill"), f("topSurface"), f("outerWall"), f("solidInfill")];
  const beads = new Uint16Array(kinds.flatMap((_, i) => Array.from({ length: 8 }, () => i)));
  const features = new Uint8Array(kinds);
  const layer = (from: number, to: number) => ({ ...emptyLayer(to - from), start: from, features: features.subarray(from, to) });
  return { layers: [layer(0, 3), layer(3, 6)], total: 6, beads, features, origin: [0, 0, 0], step: [1, 1, 1] };
}

describe("light set of the preview", () => {
  it("keeps what can be seen from outside", () => {
    const light = lightMoves(paths(), new Set());
    expect(Array.from(light.source)).toEqual([0, 3, 4]);
    expect(Array.from(light.ends)).toEqual([1, 3]);
    expect(Array.from(light.beads)).toEqual([0, 3, 4].flatMap((n) => Array.from({ length: 8 }, () => n)));
  });

  it("joins the tiny moves of a wall and keeps its corners", () => {
    // Along x with a 0.05 mm wobble, then a corner up along y; steps of 0.01 mm.
    const points = [
      [0, 0],
      [100, 5],
      [200, 0],
      [300, 0],
      [300, 100],
    ];
    const beads = new Uint16Array(points.slice(1).flatMap((p, i) => [...points[i]!, ...p, 7, 420, 200, 0]));
    const features = new Uint8Array(4);
    const light = lightMoves(
      { layers: [{ ...emptyLayer(4), features }], total: 4, beads, features, origin: [0, 0, 0], step: [0.01, 0.01, 0.01] },
      new Set(),
    );
    expect(Array.from(light.beads)).toEqual([0, 0, 300, 0, 7, 420, 200, 0, 300, 0, 300, 100, 7, 420, 200, 0]);
    expect(Array.from(light.source)).toEqual([0, 3]);
    expect(Array.from(light.ends)).toEqual([2]);
  });

  it("keeps the inside when the outer walls are hidden", () => {
    const light = lightMoves(paths(), new Set([`f${f("outerWall")}`]));
    expect(Array.from(light.source)).toEqual([1, 2, 3, 5]);
  });
});
