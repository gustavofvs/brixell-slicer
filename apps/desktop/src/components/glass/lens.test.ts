import { describe, expect, it } from "vitest";
import { weakComputer } from "@/lib/effects";
import { lensVector } from "./lens";

const shape = { width: 200, height: 60, radius: 30, bezel: 14 };

describe("lensVector", () => {
  it("leaves the middle flat so text is not distorted", () => {
    expect(lensVector(100, 30, shape)).toEqual([0, 0]);
  });

  it("pulls the backdrop inward at each rim, evenly on both sides", () => {
    const [left] = lensVector(1, 30, shape);
    const [right] = lensVector(199, 30, shape);
    expect(left).toBeGreaterThan(0.5);
    expect(right).toBeCloseTo(-left);
    const [, top] = lensVector(100, 1, shape);
    expect(top).toBeGreaterThan(0.5);
  });

  it("does nothing outside the rounded corner", () => {
    expect(lensVector(0.5, 0.5, shape)).toEqual([0, 0]);
  });
});

describe("weakComputer", () => {
  it("spots few cores or little memory", () => {
    expect(weakComputer({ hardwareConcurrency: 4 })).toBe(true);
    expect(weakComputer({ hardwareConcurrency: 8, deviceMemory: 2 })).toBe(true);
    expect(weakComputer({ hardwareConcurrency: 8 })).toBe(false);
  });
});
