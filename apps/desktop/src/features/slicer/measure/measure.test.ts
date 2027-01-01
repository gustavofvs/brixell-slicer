import { describe, expect, it } from "vitest";
import { Mat4 } from "../math3d";
import type { V3 } from "../paint";
import { topologyOf } from "../painting/topology";
import { featureAt, type Feature, type Solid } from "./features";
import { addFeature, measure } from "./measure";

async function solid(triangles: V3[][], matrix = new Mat4()): Promise<Solid> {
  const positions = new Float32Array(triangles.flat(2));
  const mesh = { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) };
  return { mesh, topology: await topologyOf(mesh), matrix };
}

/** An upright column of `sides` sides, closed above and below. */
function column(radius: number, height: number, sides: number): V3[][] {
  const at = (i: number, z: number): V3 => [radius * Math.cos((2 * Math.PI * i) / sides), radius * Math.sin((2 * Math.PI * i) / sides), z];
  return Array.from({ length: sides }, (_, i): V3[][] => {
    const [a, b, c, d] = [at(i, 0), at((i + 1) % sides, 0), at((i + 1) % sides, height), at(i, height)];
    return [
      [a, b, c],
      [a, c, d],
      [d, c, [0, 0, height]],
      [b, a, [0, 0, 0]],
    ];
  }).flat();
}

const box = (w: number) => column(w * Math.SQRT1_2, 10, 4);
/** The triangle of the top under a point. */
const TOP = 2;

describe("what the ruler holds on to", () => {
  it("tells a corner, an edge and a face apart", async () => {
    const s = await solid(box(20));
    // The corners are at ±14.14 on each axis.
    const corner = s.mesh.positions[0]!;
    expect(featureAt(s, TOP, [corner - 0.2, 0.1, 10], 1)).toMatchObject({ kind: "point", at: [corner, 0, 10] });
    const edge = featureAt(s, TOP, [corner / 2 - 0.1, corner / 2 - 0.1, 10], 1);
    expect(edge.kind).toBe("edge");
    expect(edge.kind === "edge" && Math.hypot(edge.a[0] - edge.b[0], edge.a[1] - edge.b[1])).toBeCloseTo(20, 3);
    const face = featureAt(s, TOP, [2, 2, 10], 1);
    expect(face).toMatchObject({ kind: "plane", normal: [0, 0, 1] });
    // All four triangles of the top, not only the one under the pointer.
    expect(face.kind === "plane" && face.skin.length).toBe(36);
  });

  it("sees the rim of a round part as a circle, from the top and from the side", async () => {
    const s = await solid(column(8, 10, 48), Mat4.translation(50, 60, 0).multiply(Mat4.scale(2, 2, 2)));
    for (const [tri, at] of [
      [TOP, [65.9, 60.5, 20]],
      [0, [66, 60.5, 19.8]],
    ] as [number, V3][]) {
      const rim = featureAt(s, tri, at, 1);
      expect(rim.kind).toBe("circle");
      if (rim.kind !== "circle") continue;
      expect(rim.radius).toBeCloseTo(16, 2);
      rim.center.forEach((v, i) => expect(v).toBeCloseTo([50, 60, 20][i]!, 2));
      // It looks where the flat top does, whichever side it is held from.
      expect(rim.normal[2]).toBeCloseTo(1, 3);
    }
    // A strip of the round wall is no face and has no edges of its own.
    expect(featureAt(s, 0, [66, 60.2, 10], 1)).toEqual({ kind: "point", at: [66, 60.2, 10] });
  });

  it("measures a part stretched in one direction by its new edges", async () => {
    const s = await solid(column(8, 10, 48), Mat4.scale(2, 1, 1));
    expect(featureAt(s, TOP, [15.9, 0.3, 10], 1).kind).not.toBe("circle");
  });
});

describe("measures", () => {
  const point = (...at: V3): Feature => ({ kind: "point", at });
  const plane = (at: V3, normal: V3): Feature => ({ kind: "plane", at, normal, skin: new Float32Array() });
  const edge = (a: V3, b: V3): Feature => ({ kind: "edge", a, b });

  it("goes straight between points and centers", () => {
    expect(measure(point(0, 0, 0), point(3, 4, 12)).distance!.mm).toBe(13);
    expect(measure({ kind: "circle", center: [0, 0, 0], normal: [0, 0, 1], radius: 4 }, point(0, 6, 8)).distance!.mm).toBe(10);
  });

  it("goes square to faces and edges, either one first", () => {
    const top = plane([50, 50, 10], [0, 0, 1]);
    expect(measure(point(1, 2, 3), top)).toEqual({ distance: { from: [1, 2, 3], to: [1, 2, 10], mm: 7 } });
    expect(measure(top, point(1, 2, 3))).toEqual({ distance: { from: [1, 2, 10], to: [1, 2, 3], mm: 7 } });
    expect(measure(point(5, 4, 0), edge([0, 0, 0], [1, 0, 0])).distance!.mm).toBe(4);
  });

  it("gives the gap of parallel faces and the angle of the others", () => {
    expect(measure(plane([0, 0, 0], [0, 0, -1]), plane([9, 9, 10], [0, 0, 1]))).toMatchObject({ angle: 0, distance: { mm: 10 } });
    const slope = measure(plane([0, 0, 0], [0, 0, 1]), plane([0, 0, 0], [0, Math.SQRT1_2, Math.SQRT1_2]));
    expect(slope.angle).toBeCloseTo(45, 6);
    expect(slope.distance).toBeUndefined();
  });

  it("measures edges that cross in the air, and edges against faces", () => {
    const m = measure(edge([-5, 0, 0], [5, 0, 0]), edge([0, -5, 3], [0, 5, 3]));
    expect(m.angle).toBeCloseTo(90, 6);
    expect(m.distance!.mm).toBeCloseTo(3, 6);
    const face = plane([0, 0, 8], [0, 0, 1]);
    expect(measure(face, edge([0, 0, 2], [4, 0, 2]))).toMatchObject({ angle: 0, distance: { mm: 6 } });
    expect(measure(edge([0, 0, 0], [1, 0, 1]), face).angle).toBeCloseTo(45, 6);
  });

  it("starts over on the third click", () => {
    const pair = addFeature(addFeature([], point(0, 0, 0)), point(1, 0, 0));
    expect(pair).toHaveLength(2);
    expect(addFeature(pair, point(5, 5, 5))).toEqual([point(5, 5, 5)]);
  });
});
