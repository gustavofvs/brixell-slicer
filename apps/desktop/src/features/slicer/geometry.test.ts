import { describe, expect, it } from "vitest";
import { Euler, Matrix4, Vector3 } from "three";
import { arrange, bestBaseNormal, checkFit, findFreeSpot, footprint, layOnFace, orientMatrix, placementMatrix, type Placement } from "./geometry";
import type { MeshReport } from "./types";

// 20 × 10 × 4 mm box with one corner at the origin.
const positions = new Float32Array([0, 0, 0, 20, 0, 0, 20, 10, 0, 0, 10, 0, 0, 0, 4, 20, 0, 4, 20, 10, 4, 0, 10, 4]);
const report = {
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 10, z: 4 } },
} as MeshReport;

const place = (p: Partial<Placement> = {}): Placement => ({ x: 100, y: 100, rotation: [0, 0, 0], scale: 1, ...p });

describe("placement geometry", () => {
  it("centers the footprint and rests on the bed", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(fp.minX).toBeCloseTo(-10);
    expect(fp.maxY).toBeCloseTo(5);
    expect(fp.lift).toBeCloseTo(2);
    expect(fp.height).toBeCloseTo(4);
  });

  it("uses the real vertices after rotation", () => {
    const fp = footprint(positions, orientMatrix(report, place({ rotation: [90, 0, 0] })));
    // Standing up: the 10 mm side is now the height.
    expect(fp.height).toBeCloseTo(10);
    expect(fp.maxY - fp.minY).toBeCloseTo(4);
  });

  it("scales uniformly", () => {
    const fp = footprint(positions, orientMatrix(report, place({ scale: 2 })));
    expect(fp.maxX - fp.minX).toBeCloseTo(40);
  });

  it("scales each axis and mirrors with a negative factor", () => {
    const fp = footprint(positions, orientMatrix(report, place({ axes: [1.5, 1, 2] })));
    expect(fp.maxX - fp.minX).toBeCloseTo(30);
    expect(fp.height).toBeCloseTo(8);
    const mirrored = orientMatrix(report, place({ axes: [-1, 1, 1] }));
    expect(mirrored.determinant()).toBeLessThan(0);
    expect(footprint(positions, mirrored).maxX - footprint(positions, mirrored).minX).toBeCloseTo(20);
  });

  it("builds a matrix that puts the lowest point on z = 0 at the chosen spot", () => {
    const p = place({ x: 50, y: 60 });
    const orient = orientMatrix(report, p);
    const fp = footprint(positions, orient);
    const m = placementMatrix(orient, p, fp).elements;
    // Corner (0, 0, 0) → (50 - 10, 60 - 5, 0)
    expect(m[12]! + 0).toBeCloseTo(40);
    expect(m[13]! + 0).toBeCloseTo(55);
    expect(m[14]! + 0).toBeCloseTo(0);
  });

  it("flags objects off the bed or too tall", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(checkFit(place(), fp, [260, 260], 260)).toBeNull();
    expect(checkFit(place({ x: 255 }), fp, [260, 260], 260)).toBe("outsideBed");
    expect(checkFit(place(), { ...fp, height: 300 }, [260, 260], 260)).toBe("tooTall");
  });

  it("finds a free spot next to existing objects", () => {
    const fp = footprint(positions, orientMatrix(report, place()));
    expect(findFreeSpot(fp, [], [260, 260])).toEqual({ x: 130, y: 130 });
    const spot = findFreeSpot(fp, [{ minX: 120, maxX: 140, minY: 125, maxY: 135 }], [260, 260]);
    const box = { minX: spot.x + fp.minX, maxX: spot.x + fp.maxX, minY: spot.y + fp.minY, maxY: spot.y + fp.maxY };
    const clear = box.maxX <= 115 || box.minX >= 145 || box.maxY <= 120 || box.minY >= 140;
    expect(clear).toBe(true);
  });
});

describe("layOnFace", () => {
  it("turns a side face down", () => {
    // Face pointing +X lies down after -90° (or equivalent) around Y.
    const r = layOnFace([0, 0, 0], new Vector3(1, 0, 0));
    const q = new Matrix4().makeRotationFromEuler(new Euler((r[0] * Math.PI) / 180, (r[1] * Math.PI) / 180, (r[2] * Math.PI) / 180, "XYZ"));
    const down = new Vector3(1, 0, 0).applyMatrix4(q);
    expect(down.z).toBeCloseTo(-1, 5);
  });

  it("keeps a part that already rests on that face", () => {
    expect(layOnFace([0, 0, 0], new Vector3(0, 0, -1))).toEqual([0, 0, 0]);
  });
});

describe("arrange", () => {
  const fp = (s: number) => ({ minX: -s / 2, maxX: s / 2, minY: -s / 2, maxY: s / 2, lift: 0, height: s });
  const obj = (id: number, s: number) => ({ id, placement: { x: 0, y: 0, rotation: [0, 0, 0] as [number, number, number], scale: 1 }, footprint: fp(s) });

  it("puts the biggest part in the center and keeps the rest apart", () => {
    const placed = arrange([obj(1, 10), obj(2, 50), obj(3, 10)], [200, 200]);
    const big = placed.find((p) => p.id === 2)!;
    expect([big.placement.x, big.placement.y]).toEqual([100, 100]);
    const boxes = placed.map((p) => {
      const s = p.id === 2 ? 50 : 10;
      return { minX: p.placement.x - s / 2, maxX: p.placement.x + s / 2, minY: p.placement.y - s / 2, maxY: p.placement.y + s / 2 };
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
        expect(overlap).toBe(false);
      }
  });
});

describe("auto orient", () => {
  it("picks the side with the most flat area", () => {
    // A thin 20 x 10 x 2 plate standing on its 10 x 2 end: the big 20 x 10 faces face ±X.
    const p = new Float32Array([0, 0, 0, 2, 0, 0, 2, 10, 0, 0, 10, 0, 0, 0, 20, 2, 0, 20, 2, 10, 20, 0, 10, 20]);
    const idx = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    const n = bestBaseNormal(p, idx)!;
    expect(Math.abs(n.x)).toBeCloseTo(1);
    expect(bestBaseNormal(new Float32Array(), new Uint32Array())).toBeNull();
  });
});
