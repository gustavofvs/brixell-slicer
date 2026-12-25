import { describe, expect, it } from "vitest";
import { analyzeMeshPrintability } from "./geometry";
import type { ObjectVolume, PlateObject } from "./state";
import type { MeshReport } from "./types";
import { outerMesh } from "./volumes";

/** A cube from 0 to `s`. */
function cube(s: number) {
  const positions = new Float32Array([0, 0, 0, s, 0, 0, s, s, 0, 0, s, 0, 0, 0, s, s, 0, s, s, s, s, 0, s, s]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  const report = { bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: s, y: s, z: s } } } as MeshReport;
  return { mesh: { positions, indices }, report };
}

const base = cube(20);
const small = cube(10);
const lookup = (id: number) => (id === 1 ? base.mesh : id === 2 ? small.mesh : undefined);
const withVolume = (offset: [number, number, number], kind: ObjectVolume["kind"] = "part") =>
  ({ id: 1, report: base.report, volumes: [{ id: 2, name: "", kind, report: small.report, offset, rotation: [0, 0, 0], scale: [1, 1, 1], settings: {} }] }) as unknown as PlateObject;
const read = (part: PlateObject) => {
  const m = outerMesh(part, lookup)!;
  return { faces: m.indices.length / 3, ...analyzeMeshPrintability(m.positions, m.indices, { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 }) };
};

describe("outerMesh", () => {
  it("sees an attached part that hangs", () => {
    expect(read(withVolume([15, 0, 5])).needsSupports).toBe(true);
  });

  it("does not count the underside of one that stands on the part or is sunk into it", () => {
    for (const z of [15, 13]) {
      const stats = read(withVolume([1, 2, z]));
      expect(stats.overhangAreaMm2).toBe(0);
      expect(stats.needsSupports).toBe(false);
    }
  });

  it("leaves the part alone when nothing solid is attached", () => {
    expect(outerMesh(withVolume([15, 0, 5], "modifier"), lookup)).toBe(base.mesh);
  });

  it("reads the same part once", () => {
    const part = withVolume([15, 0, 5]);
    expect(outerMesh(part, lookup)).toBe(outerMesh(part, lookup));
  });
});
