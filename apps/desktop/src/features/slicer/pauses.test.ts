import { describe, expect, it } from "vitest";
import { hasPause, keepPauses, pauseLayer, togglePause } from "./pauses";

describe("pauses", () => {
  it("adds, sorts and removes a pause by height", () => {
    const one = togglePause([], 2.4);
    const two = togglePause(one, 0.8);
    expect(two).toEqual([0.8, 2.4]);
    expect(hasPause(two, 2.4000001)).toBe(true);
    expect(togglePause(two, 2.4)).toEqual([0.8]);
  });

  it("lands on the first layer at or above the height", () => {
    expect(pauseLayer([0.2, 0.4, 0.6], 0.39)).toBe(1);
    expect(pauseLayer([0.2, 0.4, 0.6], 0.6)).toBe(2);
    expect(pauseLayer([0.2, 0.4, 0.6], 9)).toBe(-1);
  });

  it("drops pauses above a shorter print", () => {
    expect(keepPauses([0.4, 12], 10)).toEqual([0.4]);
  });
});
