import { describe, expect, it } from "vitest";
import { STAGES, towerStage } from "./homeWorldStage";

describe("towerStage", () => {
  it("shows the first layers as soon as the print starts and grows with it", () => {
    expect(towerStage(0)).toBe(1);
    expect(towerStage(52)).toBe(7);
    const all = Array.from({ length: 101 }, (_, p) => towerStage(p));
    expect(all).toEqual([...all].sort((a, b) => a - b));
  });

  it("keeps the finished tower for the finished print", () => {
    expect(towerStage(100)).toBe(STAGES - 1);
  });
});
