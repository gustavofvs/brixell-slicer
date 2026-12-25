import { describe, expect, it } from "vitest";
import { costOf } from "./cost";
import { DEFAULT_COST, initialState, reducer } from "./state";
import type { SliceResult } from "./types";

const summary = { gramsPerFilament: [50, 10], printSeconds: 7200 };

describe("what a print costs", () => {
  // The same numbers as `adds_every_part` in crates/core/src/cost.rs.
  it("adds every part, as the engine does", () => {
    const inputs = { pricePerKg: [100, 150], printerWatts: 200, energyPriceKwh: 1, printerPrice: 4000, printerLifetimeHours: 4000, failureRate: 0.2 };
    expect(costOf(summary, inputs)).toEqual({ filament: 6.5, energy: 0.4, machineWear: 2, failures: 2.23, total: 11.13 });
  });

  it("follows a new price on every plate already sliced", () => {
    const result = { summary, cost: costOf(summary, DEFAULT_COST) } as unknown as SliceResult;
    const done = { status: "done", result, stale: false } as const;
    const state = { ...initialState(), plates: [[], []], plateSlices: [{ status: "idle" } as const, done], slice: done };
    const cost = { ...DEFAULT_COST, pricePerKg: [200, 200, 200, 200] };
    const next = reducer(state, { type: "setCost", cost });
    for (const slice of [next.slice, next.plateSlices[1]!]) {
      expect(slice.status === "done" && !slice.stale && slice.result.cost).toEqual(costOf(summary, cost));
    }
  });
});
