import { describe, expect, it } from "vitest";
import { Mat4 } from "../math3d";
import {
  anglesOf,
  axesOf,
  faceOf,
  goodPlaces,
  grooveFits,
  grooveFor,
  grooveOutline,
  insideOf,
  isEmpty,
  LOOKS,
  misfitOf,
  planeFromLine,
  PRESETS,
  sectionOf,
  swapSides,
  toPlate,
  turnFrom,
  type Body,
  type CutPlane,
} from "./plane";

/** A box from 0 to (w, d, h). */
function box(w: number, d: number, h: number, hollow = false, at: [number, number, number] = [0, 0, 0]): Body {
  const p = [0, 1].flatMap((z) => [0, 1].flatMap((y) => [0, 1].flatMap((x) => [x * w, y * d, z * h])));
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ] as const;
  return {
    positions: Float32Array.from(p),
    indices: Uint32Array.from(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])),
    matrix: Mat4.translation(...at),
    hollow,
  };
}

const plane = (at: [number, number, number], angles: [number, number, number] = [0, 0, 0]): CutPlane => ({ at, turn: turnFrom(angles) });

describe("cut plane", () => {
  it("keeps the angles typed in", () => {
    for (const a of [
      [0, 0, 0],
      [90, 0, 0],
      [90, 0, 90],
      [30, -20, 45],
      [0, 90, 0],
      [0, -90, 0],
    ] as [number, number, number][])
      expect(anglesOf(plane([0, 0, 0], a)).map((v) => Math.round(v))).toEqual(a);
  });

  it("stands up to face the front and the side", () => {
    const n = (a: [number, number, number]) => axesOf(plane([0, 0, 0], a))[2];
    expect(n([...PRESETS.flat]).z).toBeCloseTo(1);
    expect(n([...PRESETS.front]).y).toBeCloseTo(-1);
    expect(n([...PRESETS.side]).x).toBeCloseTo(1);
  });

  it("swaps its sides and stays where it is", () => {
    const p = plane([1, 2, 3], [30, 10, 50]);
    const q = swapSides(p);
    const [a, b] = [axesOf(p), axesOf(q)];
    expect(b[2].dot(a[2])).toBeCloseTo(-1);
    expect(b[0].dot(a[0])).toBeCloseTo(1);
  });

  it("goes through the line drawn on the screen", () => {
    const p = planeFromLine({ x: 0, y: -100, z: 50 }, { x: -0.1, y: 1, z: 0.05 }, { x: 0.1, y: 1, z: -0.05 }, [0, 0, 50])!;
    const n = axesOf(p)[2];
    // Seen from the front it falls to the right.
    expect(n.z).toBeGreaterThan(0);
    expect(n.x / n.z).toBeCloseTo(0.5);
    expect(n.y).toBeCloseTo(0);
    expect(p.at[2]).toBeCloseTo(50);
    expect(planeFromLine({ x: 0, y: 0, z: 9 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 }, [0, 0, 0])).toBeNull();
  });
});

describe("cut face", () => {
  const middle = plane([20, 10, 15]);

  it("finds the outline, in the plane's own numbers", () => {
    const s = sectionOf([box(40, 20, 30)], middle);
    expect(s.min.map(Math.round)).toEqual([-20, -10, -15]);
    expect(s.max.map(Math.round)).toEqual([20, 10, 15]);
    expect(insideOf(s, 19, 9)).toBe(true);
    expect(insideOf(s, 21, 0)).toBe(false);
    expect(isEmpty(sectionOf([box(40, 20, 30)], plane([0, 0, 31])))).toBe(true);
    const up = sectionOf([box(40, 20, 30)], plane([20, 10, 15], [90, 0, 0]));
    expect([up.max[0] - up.min[0], up.max[1] - up.min[1]].map(Math.round)).toEqual([40, 30]);
  });

  it("knows a joined part is solid and a negative one is not", () => {
    const s = sectionOf([box(40, 20, 30), box(10, 10, 30, false, [5, 5, 0]), box(10, 10, 30, true, [25, 5, 0])], middle);
    expect(insideOf(s, -10, 0)).toBe(true);
    expect(insideOf(s, 10, 0)).toBe(false);
  });

  it("turns away connectors off the face, on each other or too deep", () => {
    const body = [box(40, 20, 30)];
    const face = faceOf(body, middle);
    const k = (x: number, y = 0) => ({ ...LOOKS.plug, x, y });
    expect(misfitOf(face, k(0), [], false)).toBeNull();
    expect(misfitOf(face, k(18), [], false)).toBe("edge");
    expect(misfitOf(face, k(0), [k(4)], false)).toBe("near");
    const low = faceOf(body, plane([20, 10, 26]));
    expect(misfitOf(low, k(0), [], false)).toBe("depth");
    // The hole goes the other way, where there is room.
    expect(misfitOf(low, k(0), [], true)).toBeNull();
    expect(misfitOf(low, { ...LOOKS.dowel, x: 0, y: 0 }, [], true)).toBe("depth");
  });

  it("offers places far apart, all of them good", () => {
    const face = faceOf([box(40, 20, 30)], middle);
    const two = goodPlaces(face, LOOKS.plug, 2, false);
    expect(two).toHaveLength(2);
    expect(Math.hypot(two[0]!.x - two[1]!.x, two[0]!.y - two[1]!.y)).toBeGreaterThan(20);
    for (const k of two) expect(misfitOf(face, k, two, false)).toBeNull();
    expect(goodPlaces(face, LOOKS.plug, 400, false).length).toBeLessThan(40);
    expect(goodPlaces(faceOf([box(4, 4, 30)], plane([2, 2, 15])), LOOKS.plug, 1, false)).toEqual([]);
  });

  it("offers a groove that fits and refuses one that doesn't", () => {
    const s = sectionOf([box(40, 20, 30)], middle);
    const g = grooveFor(s);
    expect(grooveFits(g, s)).toBe(true);
    expect(grooveFits({ ...g, depth: 15 }, s)).toBe(false);
    expect(grooveFits({ ...g, width: 39 }, s)).toBe(false);
    expect(grooveFits({ ...g, grooveAngle: 60 }, s)).toBe(false);
    expect(grooveOutline(g, s, 0)).toHaveLength(6);
  });

  it("puts a place of the face back on the plate", () => {
    expect(toPlate(plane([5, 5, 5], [90, 0, 0]), 1, 2, 3).map((v) => Math.round(v))).toEqual([6, 2, 7]);
  });
});
