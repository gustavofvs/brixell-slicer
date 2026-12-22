import { describe, expect, it } from "vitest";
import type { PlateObject } from "./state";
import { firstSlot, hasEarlySwap, oneByOnePlan, swapLoad } from "./swaps";

let ids = 0;
const part = (filament: number, height: number, more: Partial<PlateObject> = {}) =>
  ({
    id: ++ids,
    filament,
    footprint: { minX: -10, maxX: 10, minY: -10, maxY: 10, lift: 0, height },
    placement: { x: 50, y: 50, rotation: [0, 0, 0], scale: 1 },
    ...more,
  }) as PlateObject;
const bed = { bedSize: [260, 260] as [number, number], maxHeight: 260, headRadius: 60, headHeight: 30 };
const swap = (layer: number, from = 1, to = 2) => ({ layer, z: layer * 0.2, from, to, seconds: 0 });

describe("swaps by hand", () => {
  it("says how much work a number of swaps is", () => {
    expect([0, 1, 6, 7, 20, 21].map(swapLoad)).toEqual(["none", "few", "few", "many", "many", "tooMany"]);
  });

  it("knows the spool to start with", () => {
    expect(firstSlot({ swaps: [swap(3, 2, 1)], gramsPerFilament: [1, 1] })).toBe(2);
    expect(firstSlot({ swaps: [], gramsPerFilament: [0, 0, 4] })).toBe(3);
    expect(firstSlot({ gramsPerFilament: [] })).toBe(1);
  });

  it("warns about a stop on a part still thin", () => {
    expect(hasEarlySwap([swap(1)])).toBe(true);
    expect(hasEarlySwap([swap(3), swap(40)])).toBe(false);
  });

  it("counts the swaps left when whole parts print one by one, shortest first", () => {
    expect(oneByOnePlan([part(1, 10), part(2, 20), part(1, 12)], [], 80, bed)?.swaps).toBe(1);
    expect(oneByOnePlan([part(1, 10)], [], 80, bed)).toBeNull();
    expect(oneByOnePlan([part(1, 10), part(2, 20)], [], 1, bed)).toBeNull();
    expect(oneByOnePlan([part(1, 10), part(2, 20)], [{ z: 2, slot: 3 }], 80, bed)).toBeNull();
    const painted = { supportEnforce: [], supportBlock: [], seamEnforce: [], seamBlock: [], colors: [[0, 2]] as [number, number][] };
    expect(oneByOnePlan([part(1, 10, { paint: painted }), part(2, 20)], [], 80, bed)).toBeNull();
  });

  it("spreads the parts so the head clears them, and leaves alone those that have the room", () => {
    const near = [part(1, 10), part(2, 20, { placement: { x: 80, y: 50, rotation: [0, 0, 0], scale: 1 } })];
    const [a, b] = oneByOnePlan(near, [], 80, bed)!.places;
    expect(Math.max(Math.abs(a!.placement.x - b!.placement.x), Math.abs(a!.placement.y - b!.placement.y)) - 20).toBeGreaterThanOrEqual(60);
    const far = [part(1, 10), part(2, 20, { placement: { x: 180, y: 50, rotation: [0, 0, 0], scale: 1 } })];
    expect(oneByOnePlan(far, [], 80, bed)).toEqual({ swaps: 1, places: [] });
  });

  it("offers nothing when the head would hit a part or the bed is too small", () => {
    expect(oneByOnePlan([part(1, 40), part(2, 50)], [], 80, bed)).toBeNull();
    expect(oneByOnePlan([part(1, 10), part(2, 60)], [], 80, bed)?.swaps).toBe(1);
    expect(oneByOnePlan([part(1, 10), part(2, 20)], [], 80, { ...bed, bedSize: [100, 100] })).toBeNull();
  });
});
