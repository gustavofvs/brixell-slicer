import { describe, expect, it } from "vitest";
import { Mat4 } from "../math3d";
import type { Body } from "../cut/plane";
import { cornersOf, earAt, earOnPlate, earsOnPlate, footOf, snapToEdge } from "./ears";

/** A box standing on the plate from (x, y), as wide, deep and tall as told. */
function box(x: number, y: number, w: number, d: number, h: number): Body {
  const positions = new Float32Array(24);
  for (let i = 0; i < 8; i++) positions.set([i & 1 ? w : 0, i & 2 ? d : 0, i & 4 ? h : 0], i * 3);
  const indices = new Uint32Array([0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]);
  return { positions, indices, matrix: Mat4.translation(x, y, 0), hollow: false };
}

const sorted = (p: [number, number][]) => p.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).sort();

describe("brim ears", () => {
  it("finds the corners that stick out", () => {
    expect(sorted(cornersOf(footOf([box(10, 20, 30, 40, 5)])))).toEqual(["10,20", "10,60", "40,20", "40,60"]);
  });

  it("leaves out the corners another body covers", () => {
    const foot = footOf([box(0, 0, 30, 30, 5), box(20, -10, 30, 50, 5)]);
    expect(sorted(cornersOf(foot))).toEqual(["0,0", "0,30", "20,-10", "20,40", "50,-10", "50,40"]);
  });

  it("puts a click on the edge, or on the corner when one is near", () => {
    const foot = footOf([box(10, 20, 30, 40, 5)]);
    const corners = cornersOf(foot);
    const edge = snapToEdge(foot, corners, [25, 15])!;
    expect(edge.at[0]).toBeCloseTo(25, 3);
    expect(edge.at[1]).toBeCloseTo(20, 3);
    expect(edge.far).toBeCloseTo(5, 3);
    const corner = snapToEdge(foot, corners, [12, 18])!;
    expect(sorted([corner.at])).toEqual(["10,20"]);
  });

  it("keeps an ear with the part, and off the plate once that side is up", () => {
    const part = { placement: { x: 100, y: 80, rotation: [0, 0, 90] as [number, number, number], scale: 2 }, footprint: { minX: -10, maxX: 10, minY: -10, maxY: 10, height: 20, lift: 10 } };
    const ear = earAt(part, [90, 70], 5);
    const back = earOnPlate(part, ear)!;
    expect(back[0]).toBeCloseTo(90, 3);
    expect(back[1]).toBeCloseTo(70, 3);
    const moved = { ...part, placement: { ...part.placement, x: 130 }, brimEars: [ear] };
    expect(earsOnPlate(moved)[0]![0]).toBeCloseTo(120, 3);
    const fallen = { ...moved, placement: { ...moved.placement, rotation: [180, 0, 90] as [number, number, number] } };
    expect(earsOnPlate(fallen)).toEqual([]);
  });
});
