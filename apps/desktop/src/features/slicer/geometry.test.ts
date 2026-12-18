import { describe, expect, it } from "vitest";
import { checkFit, findFreeSpot, footprint, orientMatrix, placementMatrix, type Placement } from "./geometry";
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
