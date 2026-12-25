import { ExtrudeGeometry, Shape } from "three";
import { describe, expect, it } from "vitest";
import { bestBaseNormal } from "./geometry";
import { postureOf } from "./posture";

/** A U-shaped bracket: a base with a tab at each end, 26 mm deep along z. */
function bracket() {
  const u = new Shape();
  u.moveTo(0, 0);
  for (const [x, y] of [[32, 0], [32, 39], [27, 39], [27, 6], [4, 6], [4, 33], [0, 33]] as const) u.lineTo(x, y);
  const geo = new ExtrudeGeometry(u, { depth: 26, bevelEnabled: false });
  const positions = new Float32Array(geo.getAttribute("position").array);
  return { positions, indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i) };
}
const down = (x: number, y: number, z: number) => ({ x, y, z });

describe("postureOf", () => {
  const { positions, indices } = bracket();

  it("sees the tabs standing apart and easy to snap off", () => {
    const standing = postureOf(positions, indices, down(0, -1, 0))!;
    const lying = postureOf(positions, indices, down(0, 0, -1))!;
    expect(standing.apart).toBeGreaterThan(0.6);
    expect(lying.apart).toBe(0);
    expect(standing.weak).toBeGreaterThan(lying.weak * 5);
  });

  it("measures a cube the same whatever its size", () => {
    const cube = (size: number) => {
      const s = new Shape();
      s.moveTo(0, 0);
      for (const [x, y] of [[size, 0], [size, size], [0, size]] as const) s.lineTo(x, y);
      const p = new Float32Array(new ExtrudeGeometry(s, { depth: size, bevelEnabled: false }).getAttribute("position").array);
      return postureOf(p, Uint32Array.from({ length: p.length / 3 }, (_, i) => i), down(0, 0, -1))!;
    };
    expect(cube(10).weak).toBeCloseTo(cube(80).weak, 1);
    expect(cube(10).weak).toBeLessThan(7);
    expect(cube(10).apart).toBe(0);
  });

  it("lays a bracket on its side, so that the layers follow the tabs", () => {
    const best = bestBaseNormal(positions, indices, 30, { strong: true })!;
    expect(Math.abs(best.z)).toBeCloseTo(1, 3);
  });
});
