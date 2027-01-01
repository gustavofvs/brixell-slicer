import { expect, it } from "vitest";
import { slicedNumbers } from "./projectPlates";
import type { PlateObject, SliceState } from "./state";

const part = (printable = true) => ({ printable }) as PlateObject;
const sliced = (gramsPerFilament: number[], stale = false) => ({ status: "done", stale, result: { summary: { printSeconds: 600.4, gramsPerFilament } } }) as unknown as SliceState;
const project = (slice: SliceState, other: SliceState, plates = [[part()], [part()]]) => ({
  plate: 0,
  objects: plates[0]!,
  plates,
  slice,
  plateSlices: [{ status: "idle" } as SliceState, other],
  slots: [
    { filament: "Anycubic PETG @Kobra 4", color: "#d4af37" },
    { filament: "Anycubic PLA @Kobra 4", color: "#ffffff" },
  ],
});

it("adds up what every plate takes", () => {
  expect(slicedNumbers(project(sliced([10, 0]), sliced([2.505, 4])))).toEqual({
    seconds: 1200,
    filaments: [
      { material: "PETG", color: "#d4af37", grams: 12.51 },
      { material: "PLA", color: "#ffffff", grams: 4 },
    ],
  });
});

it("says nothing when a plate was changed or never sliced", () => {
  expect(slicedNumbers(project(sliced([10]), sliced([2], true)))).toBeUndefined();
  expect(slicedNumbers(project(sliced([10]), { status: "idle" }))).toBeUndefined();
  expect(slicedNumbers(project(sliced([10]), { status: "idle" }, [[part()], [part(false)]]))?.seconds).toBe(600);
});
