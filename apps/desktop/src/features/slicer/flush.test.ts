import { describe, expect, it } from "vitest";
import { autoFlush, dropSlot, flushBetween, flushMatrix, flushRequest, MAX_FLUSH } from "./flush";

describe("flushing volumes", () => {
  it("purges more going from dark to light than the other way", () => {
    const toWhite = flushBetween("#000000", "#ffffff");
    const toBlack = flushBetween("#ffffff", "#000000");
    expect(toWhite).toBeGreaterThan(toBlack);
    expect(toWhite).toBeLessThanOrEqual(MAX_FLUSH);
    expect(flushBetween("#ff0000", "#fe0101")).toBeLessThan(100);
    expect(flushBetween("#123456", "#123456")).toBe(0);
  });

  it("has zeros on the diagonal", () => {
    const m = autoFlush(["#ffffff", "#000000", "#ff0000"]);
    expect(m.map((row, i) => row[i])).toEqual([0, 0, 0]);
  });

  it("fills slots the user's matrix lacks and sends only the filaments used", () => {
    const flush = { volumes: [[0, 111]], multiplier: 1.2 };
    const colors = ["#ffffff", "#000000", "#ff0000"];
    const m = flushMatrix(flush, colors);
    expect(m[0]![1]).toBe(111);
    expect(m[1]![0]).toBe(flushBetween("#000000", "#ffffff"));
    expect(flushRequest(flush, colors, 1)).toBeUndefined();
    const req = flushRequest(flush, colors, 2)!;
    expect(req.volumes).toHaveLength(4);
    expect(req.multiplier).toBe(1.2);
    expect(dropSlot({ volumes: null, multiplier: 1 }, 0).volumes).toBeNull();
  });
});
