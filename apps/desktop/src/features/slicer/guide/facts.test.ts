import { BoxGeometry, CylinderGeometry, SphereGeometry, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it } from "vitest";
import { footprint, orientMatrix, type Placement } from "../geometry";
import type { MeshReport } from "../types";
import { readParts } from "./facts";

const placement = { x: 100, y: 100, rotation: [0, 0, 0], scale: 1 } as Placement;

function look(g: BufferGeometry, place: Placement = placement, thin?: number) {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  const report = {
    bounds: { min, max },
    dimensions: [max.x - min.x, max.y - min.y, max.z - min.z],
    isWatertight: true,
  } as unknown as MeshReport;
  const mesh = { positions: new Float32Array(g.getAttribute("position").array), indices: new Uint32Array(g.getIndex()!.array) };
  const fp = footprint(mesh.positions, orientMatrix(report, place));
  return readParts([{ id: 1, report, placement: place, footprint: fp }], () => mesh, 45, new Map(thin === undefined ? [] : [[1, thin]]));
}

describe("what Brix sees in a part", () => {
  it("a box has straight walls, a flat top and corners for the seam", () => {
    const facts = look(new BoxGeometry(40, 30, 20));
    expect(facts.slopedShare).toBe(0);
    expect(facts.flatTopMm2).toBeCloseTo(1200, 0);
    expect(facts.roundWalls).toBe(false);
    expect(facts.largestMm).toBeCloseTo(40);
  });

  it("an upright cylinder is round; a sphere is mostly slopes", () => {
    expect(look(new CylinderGeometry(20, 20, 50, 72).rotateX(Math.PI / 2)).roundWalls).toBe(true);
    expect(look(new SphereGeometry(20, 48, 32)).slopedShare).toBeGreaterThan(0.6);
  });

  it("tells a flat face in the air from the base, and a tall thin part from a wide one", () => {
    // A slab on a narrower foot: 60 × 40 over 20 × 40, seen from below.
    const slab = new BoxGeometry(60, 40, 10).translate(0, 0, 25);
    const table = mergeGeometries([slab, new BoxGeometry(20, 40, 20).translate(0, 0, 10)]);
    expect(look(table).flatUnderMm2).toBeCloseTo(2400, 0);
    expect(look(new BoxGeometry(40, 30, 20)).flatUnderMm2).toBe(0);
    expect(look(new BoxGeometry(12, 12, 120)).slender).toBe(true);
    expect(look(table).slender).toBe(false);
  });

  it("thin walls follow the size of the part", () => {
    expect(look(new BoxGeometry(10, 10, 10), { ...placement, scale: 2 }, 0.4).thinWallMm).toBeCloseTo(0.8);
  });
});
