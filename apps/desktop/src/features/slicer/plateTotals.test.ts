import { describe, expect, it } from "vitest";
import { projectTotals } from "./plateTotals";
import { initialState, type PlateObject, type SliceState } from "./state";
import type { SliceResult } from "./types";

const done = (gramsPerFilament: number[], printSeconds: number, total: number, stale = false): SliceState => ({
  status: "done",
  stale,
  result: { summary: { gramsPerFilament, printSeconds }, cost: { total } } as unknown as SliceResult,
});
const part = {} as PlateObject;
const project = (slices: SliceState[], open = 0) => ({
  ...initialState(),
  setup: null,
  plate: open,
  plates: slices.map(() => [part]),
  objects: [part],
  plateSlices: slices,
  slice: slices[open]!,
});

describe("what the whole project spends", () => {
  it("adds every plate and every filament", () => {
    const totals = projectTotals(project([done([10, 5], 3600, 2), done([20], 1800, 3.5)]));
    expect(totals).toMatchObject({ complete: true, ready: 2, grams: 35, seconds: 5400, cost: 5.5, gramsPerSlot: [30, 5] });
  });

  it("leaves out plates that changed, failed or were never sliced, and says so", () => {
    const error = { code: "engine", detail: "" } as never;
    const totals = projectTotals(project([done([10], 60, 1), done([99], 60, 9, true), { status: "error", error }, { status: "idle" }]));
    expect(totals).toMatchObject({ complete: false, ready: 1, grams: 10 });
    expect(totals.rows.map((r) => r.status)).toEqual(["ready", "stale", "failed", "waiting"]);
  });

  it("reads the open plate from the state being edited and skips empty plates", () => {
    const s = project([done([99], 60, 1), done([7], 60, 1), { status: "idle" }]);
    const totals = projectTotals({ ...s, plates: [s.plates[0]!, s.plates[1]!, []], slice: done([1], 60, 1) });
    expect(totals).toMatchObject({ complete: true, grams: 8 });
  });
});
