import { describe, expect, it } from "vitest";
import { addPoint, distance } from "./measure";

describe("measure", () => {
  it("measures straight-line distance", () => {
    expect(distance([0, 0, 0], [3, 4, 12])).toBe(13);
  });
  it("starts over on the third click", () => {
    let pts = addPoint([], [0, 0, 0]);
    pts = addPoint(pts, [1, 0, 0]);
    expect(pts).toHaveLength(2);
    expect(addPoint(pts, [5, 5, 5])).toEqual([[5, 5, 5]]);
  });
});
