import { describe, expect, it } from "vitest";
import { backToPlate } from "../cut/plane";
import { EMPTY_PAINT, PaintStroke, type PaintTree, type V3 } from "../paint";
import { carryPaint } from "./carry";

const AT_HOME = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A box of twelve triangles, two per side: bottom, top, front, right, back, left. */
function box([x0, y0, z0]: V3, [x1, y1, z1]: V3) {
  const c: V3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const sides = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const indices = sides.flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!]);
  return { positions: Float32Array.from(c.flat()), indices: Uint32Array.from(indices) };
}

describe("paint on what a part was made into", () => {
  const whole = box([0, 0, 0], [20, 20, 20]);
  // Front blue, top red, support on the right.
  const paint = { ...EMPTY_PAINT, colors: [[2, 3], [3, 3], [4, 2], [5, 2]] as [number, number][], supportEnforce: [6, 7] };

  it("stays on the old faces and leaves the cut bare", async () => {
    const [low, high] = await carryPaint([{ mesh: whole, matrix: AT_HOME, paint }], [{ mesh: box([0, 0, 0], [20, 20, 8]) }, { mesh: box([0, 0, 8], [20, 20, 20]) }]);
    expect(low!.colors).toEqual([[4, 2], [5, 2]]);
    expect(low!.supportEnforce).toEqual([6, 7]);
    expect(high!.colors).toEqual([[2, 3], [3, 3], [4, 2], [5, 2]]);
  });

  it("finds its way back from a half that was laid on its cut face", async () => {
    // Cut at z = 8 and turned over: y and z change sign around the plane.
    const options = { origin: [0, 0, 8] as V3, rotation: [0, 0, 0, 1] as [number, number, number, number] };
    const turned = box([0, -20, 0], [20, 0, 8]);
    const [low] = await carryPaint([{ mesh: whole, matrix: AT_HOME, paint }], [{ mesh: turned, matrix: backToPlate(options, "lower", "onCut") }]);
    // What was in front is now behind.
    expect(low!.colors).toEqual([[8, 2], [9, 2]]);
  });

  it("follows a spot smaller than the face it is on", async () => {
    const stroke = new PaintStroke(whole, EMPTY_PAINT, { color: 4 });
    stroke.brush([4, 5], [10, 0, 10], 4, false);
    const [low] = await carryPaint([{ mesh: whole, matrix: AT_HOME, paint: stroke.finish() }], [{ mesh: box([0, 0, 0], [20, 20, 10]) }]);
    expect(low!.colors).toEqual([]);
    // Half of the spot is left, all on one of the two triangles of that side (100 mm²).
    const share = (tree: PaintTree): number => (typeof tree === "number" ? (tree === 4 ? 1 : 0) : tree.reduce<number>((sum, k) => sum + share(k) / 4, 0));
    const areas = Object.entries(low!.fine!.color!).map(([t, tree]) => [t, share(tree) * 100] as const);
    expect(areas).toHaveLength(1);
    expect(Math.abs(areas[0]![1] - (Math.PI * 16) / 2)).toBeLessThan(2);
  });

  it("has nothing to give when nothing was painted", async () => {
    expect(await carryPaint([{ mesh: whole, matrix: AT_HOME, paint: EMPTY_PAINT }], [{ mesh: whole }])).toEqual([undefined]);
  });
});
