import { describe, expect, it } from "vitest";
import { brush, heightAt, layerCount, samples, smooth, toProfile } from "./layerProfile";

describe("variable layer height", () => {
  const profile: [number, number][] = [
    [0, 0.1],
    [10, 0.1],
    [20, 0.3],
  ];

  it("reads heights between and past the points", () => {
    expect(heightAt(profile, 5, 0.2)).toBe(0.1);
    expect(heightAt(profile, 15, 0.2)).toBeCloseTo(0.2);
    expect(heightAt(profile, 30, 0.2)).toBe(0.3);
    expect(heightAt([], 5, 0.2)).toBe(0.2);
  });

  it("brushes around a height and keeps the limits", () => {
    const flat = samples([], 0.2, 20, 41);
    const done = brush(flat, 10, 0.05, 2, [0.08, 0.28]);
    expect(done[20]!.h).toBe(0.08);
    expect(done[0]!.h).toBe(0.2);
    expect(done[19]!.h).toBeLessThan(0.2);
  });

  it("smooths steps and forgets a flat curve", () => {
    const step = samples(profile, 0.2, 20, 21);
    const even = smooth(step, 2);
    expect(even[15]!.h).toBeGreaterThan(step[14]!.h - 0.05);
    expect(toProfile(samples([], 0.2, 20), 0.2)).toBeUndefined();
    expect(toProfile(step, 0.2)?.length).toBe(21);
  });

  it("counts the layers a curve gives", () => {
    expect(layerCount([], 0.2, 0.2, 10)).toBe(50);
    expect(layerCount([[0, 0.1]], 0.2, 0.2, 10)).toBeGreaterThan(95);
  });
});
