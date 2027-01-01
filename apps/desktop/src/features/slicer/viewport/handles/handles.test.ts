import { Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { alongLine, angleOn, ringPlane, snap, turnBetween } from "./math";
import { LENGTH, ring, shape } from "./shapes";

const X = new Vector3(1, 0, 0);

describe("handles", () => {
  it("follows the pointer along the handle's own line", () => {
    const from = new Vector3(40, -100, 80);
    const ray = new Ray(from, new Vector3(25, 3, 0).sub(from).normalize());
    // The point of the X line nearest to a ray that passes 3 mm beside it is not far from 25.
    expect(alongLine(ray, new Vector3(0, 3, 0), X)).toBeCloseTo(25, 5);
  });

  it("does not jump when the line points at the eye", () => {
    expect(alongLine(new Ray(new Vector3(-50, 0, 0), X.clone()), new Vector3(), X)).toBeNull();
  });

  it("turns by the right hand around every axis", () => {
    for (const axis of [X, new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) {
      const plane = ringPlane(axis);
      const at = plane[0].clone().applyAxisAngle(axis, 0.7);
      expect(angleOn(plane, at)).toBeCloseTo(0.7, 6);
    }
  });

  it("keeps counting past half a turn", () => {
    let turned = 0;
    let last = 0;
    for (let i = 1; i <= 30; i++) {
      const a = Math.atan2(Math.sin(i * 0.2), Math.cos(i * 0.2));
      turned += turnBetween(last, a);
      last = a;
    }
    expect(turned).toBeCloseTo(6, 6);
  });

  it("snaps both ways", () => {
    expect(snap(12.4, 5)).toBe(10);
    expect(snap(-12.6, 5)).toBe(-15);
  });

  it("draws solids as long as they say, facing out", () => {
    for (const name of ["arrow", "stretch", "both", "turn"] as const) {
      const g = shape(name);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(max.x - min.x).toBeGreaterThan(LENGTH[name] - 8);
      expect(max.x - min.x).toBeLessThan(LENGTH[name] + 4);
      const p = g.getAttribute("position");
      const n = g.getAttribute("normal");
      // The top of the slab looks up.
      let top = 0;
      for (let i = 0; i < p.count; i++) if (p.getZ(i) > p.getZ(top)) top = i;
      expect(n.getZ(top)).toBeGreaterThan(0.8);
    }
    expect(ring().getAttribute("position").count).toBeGreaterThan(0);
  });
});
