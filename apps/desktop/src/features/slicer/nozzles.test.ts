import { describe, expect, it } from "vitest";
import { nozzleOf } from "./nozzles";
import { initialState, reducer, type PlateObject, type SlicerState } from "./state";
import type { PrinterSetup } from "./types";

const LEFT: [number, number, number, number] = [325, 0, 350, 320];
const RIGHT: [number, number, number, number] = [0, 0, 25, 320];

const setup = {
  machine: {
    name: "two",
    bedSize: [350, 320],
    maxHeight: 325,
    nozzles: 2,
    mainNozzle: 1,
    blocked: [RIGHT],
    eachNozzle: [
      { blocked: [LEFT], maxHeight: 320, refuses: ["TPU"] },
      { blocked: [RIGHT], maxHeight: 325, refuses: ["PPA-CF"] },
    ],
  },
  processes: [{ name: "0.20", layerHeight: 0.2, values: {} }],
  defaultProcess: "0.20",
  filaments: [
    { name: "PLA", material: "PLA" },
    { name: "TPU", material: "TPU" },
    { name: "PPA", material: "PPA-CF" },
  ],
  defaultFilament: "PLA",
  settings: [],
  strengths: [],
} as unknown as PrinterSetup;

const obj = (id: number, filament: number): PlateObject =>
  ({
    id,
    name: `o${id}`,
    filament,
    placement: { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: 0, maxX: 0, minY: 0, maxY: 0, lift: 0, height: 0 },
  }) as unknown as PlateObject;

const start = (...filaments: string[]): SlicerState => ({
  ...initialState(),
  setup,
  process: "0.20",
  slots: filaments.map((filament) => ({ filament, color: "#ffffff" })),
});

describe("the nozzle of each filament", () => {
  it("is the main one, unless its maker keeps the material out of it", () => {
    const s = start("PLA", "TPU", "PPA");
    expect([0, 1, 2].map((i) => nozzleOf(s, i))).toEqual([1, 1, 0]);
    expect(nozzleOf(reducer(s, { type: "setSlot", slot: 0, patch: { nozzle: 0 } }), 0)).toBe(0);
    // Swapped by hand, every spool goes through the same one.
    expect([0, 1, 2].map((i) => nozzleOf({ ...s, manualSwap: true }, i))).toEqual([1, 1, 1]);
  });

  it("decides which part of the bed is free", () => {
    let s = reducer(start("PLA", "PLA"), { type: "objectsAdded", objects: [obj(1, 1)] });
    expect(s.setup!.machine.blocked).toEqual([RIGHT]);
    expect(s.setup!.machine.maxHeight).toBe(325);

    s = reducer(s, { type: "setSlot", slot: 0, patch: { nozzle: 0 } });
    expect(s.setup!.machine.blocked).toEqual([LEFT]);
    expect(s.setup!.machine.maxHeight).toBe(320);

    // Both in use: only what both reach.
    s = reducer(s, { type: "objectsAdded", objects: [obj(2, 2)] });
    expect(s.setup!.machine.blocked).toHaveLength(2);

    // Nothing about the bed changed, so nobody watching it is woken up.
    const { machine } = s.setup!;
    expect(reducer(s, { type: "select", id: 1 }).setup!.machine).toBe(machine);
  });

  it("makes what was sliced out of date when it changes", () => {
    let s = reducer(start("PLA"), { type: "objectsAdded", objects: [obj(1, 1)] });
    s = reducer(s, { type: "sliceStarted", at: 1 });
    s = reducer(s, { type: "sliceFailed", at: 1, error: { code: "nozzleReach", detail: "a" } });
    expect(reducer(s, { type: "setSlot", slot: 0, patch: { color: "#000000" } }).slice.status).toBe("error");
    expect(reducer(s, { type: "setSlot", slot: 0, patch: { nozzle: 0 } }).slice.status).toBe("idle");
  });
});
