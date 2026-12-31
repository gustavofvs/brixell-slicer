import { BoxGeometry, ConeGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Path, Shape, SphereGeometry, Vector2, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it } from "vitest";
import { footprint, orientMatrix, type Placement } from "../geometry";
import type { MeshReport } from "../types";
import { readParts } from "./facts";

const placement = { x: 100, y: 100, rotation: [0, 0, 0], scale: 1 } as Placement;

function look(g: BufferGeometry, place: Placement = placement, thin?: number, volumeMm3 = 0) {
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  const report = {
    bounds: { min, max },
    dimensions: [max.x - min.x, max.y - min.y, max.z - min.z],
    isWatertight: true,
    volumeMm3,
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

  it("a vase that swells is still round, and a bracket fills little of its box", () => {
    const vase = new LatheGeometry([[0, 0], [30, 0], [38, 40], [28, 90], [26, 90], [36, 40], [28, 2], [0, 2]].map(([r, z]) => new Vector2(r, z)), 96).rotateX(Math.PI / 2);
    expect(look(vase).roundWalls).toBe(true);
    expect(look(new BoxGeometry(40, 30, 20), placement, undefined, 24_000).solid).toBe(1);
    expect(look(new BoxGeometry(40, 30, 20), { ...placement, scale: 2 }, undefined, 6_000).solid).toBeCloseTo(0.25);
    // Unknown volume: nothing is said of it.
    expect(look(new BoxGeometry(40, 30, 20)).solid).toBe(1);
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

  it("finds round holes and their size, and does not take a square one for them", () => {
    const plate = (cut: Path) => {
      const shape = new Shape([new Vector2(0, 0), new Vector2(40, 0), new Vector2(40, 40), new Vector2(0, 40)]);
      shape.holes.push(cut);
      const g = new ExtrudeGeometry(shape, { depth: 6, bevelEnabled: false, curveSegments: 24 });
      g.setIndex([...Array(g.getAttribute("position").count).keys()]);
      return g;
    };
    const round = look(plate(new Path().absarc(20, 20, 2.5, 0, Math.PI * 2, true)));
    expect(round.holeMm).toBeCloseTo(5, 0);
    expect(round.vessel).toBe(false);
    expect(round.bulkMm2).toBeCloseTo(1600 - Math.PI * 2.5 ** 2, -1);
    expect(look(plate(new Path([new Vector2(15, 15), new Vector2(15, 25), new Vector2(25, 25), new Vector2(25, 15)]))).holeMm).toBeNull();
    // The same part mirrored has the same hole.
    expect(look(plate(new Path().absarc(20, 20, 2.5, 0, Math.PI * 2, true)), { ...placement, axes: [-1, 1, 1] }).holeMm).toBeCloseTo(5, 0);
  });

  it("knows a cup from a pipe", () => {
    const turned = (profile: [number, number][]) => new LatheGeometry(profile.map(([r, z]) => new Vector2(r, z)), 64).rotateX(Math.PI / 2);
    expect(look(turned([[0, 0], [20, 0], [20, 50], [18, 50], [18, 2], [0, 2]])).vessel).toBe(true);
    expect(look(turned([[18, 0], [20, 0], [20, 50], [18, 50], [18, 0]])).vessel).toBe(false);
    expect(look(new BoxGeometry(40, 30, 20)).vessel).toBe(false);
  });

  it("measures the smallest foot and sees a tip", () => {
    const legs = mergeGeometries([
      new BoxGeometry(60, 40, 10).translate(0, 0, 25),
      new BoxGeometry(6, 6, 20).translate(-20, 0, 10),
      new BoxGeometry(20, 20, 20).translate(20, 0, 10),
    ]);
    expect(look(legs).footMm2).toBeCloseTo(36, 0);
    expect(look(legs).pointed).toBe(false);
    expect(look(new ConeGeometry(15, 60, 48).rotateX(Math.PI / 2)).pointed).toBe(true);
  });

  it("thin walls follow the size of the part", () => {
    expect(look(new BoxGeometry(10, 10, 10), { ...placement, scale: 2 }, 0.4).thinWallMm).toBeCloseTo(0.8);
  });
});
