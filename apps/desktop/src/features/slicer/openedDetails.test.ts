import { describe, expect, it } from "vitest";
import { broughtBy, planOneColor, planSlots } from "./openedDetails";
import { initialState, type PlateObject, type SlicerState } from "./state";
import type { ModelInfo, OpenedDetails, PrinterSetup } from "./types";

const model = (id: number, x = 0): ModelInfo =>
  ({ id, name: `m${id}`, source: "/a.3mf", report: { bounds: { min: { x, y: 0, z: 0 }, max: { x: x + 10, y: 10, z: 10 } } } }) as ModelInfo;
const details = (over: Partial<OpenedDetails> = {}): OpenedDetails => ({ id: 1, filament: 1, paint: { support: [], seam: [], fuzzy: [], color: [] }, settings: {}, volumes: [], ...over });
const machine = { name: "K", multiMaterial: true };
const setup = {
  machine,
  defaultFilament: "My PETG",
  filaments: [
    { name: "My PETG", material: "PETG" },
    { name: "Their PLA", material: "PLA" },
  ],
} as unknown as PrinterSetup;
const plate = (over: Partial<SlicerState> = {}): SlicerState => ({
  ...initialState(),
  setup,
  slots: ["#ffffff", "#ff0000", "#00ff00", "#0000ff"].map((color) => ({ filament: "My PETG", color })),
  ...over,
});
const FILE = { "/a.3mf": ["#111111", "#FF0505", "#222222", "#00AAFF"].map((color) => ({ color, material: "PLA" })) };
const colored = details({ filament: 2, paint: { support: [[3, 1], [4, 2]], seam: [[5, [1, 0, 2, 0]]], fuzzy: [], color: [[0, 4], [1, [0, 4, 2, 0]]] } });

describe("files of other slicers", () => {
  it("prints in the plate's first filament when the file has one colour", () => {
    const plan = planSlots(plate(), { models: [model(1)], details: [details({ filament: 3 })], filaments: FILE });
    expect(plan.slots).toBeUndefined();
    expect(broughtBy(model(1), details({ filament: 3 }), plan)).toEqual({ filament: 1 });
  });

  it("brings its colours to an empty plate, in the filament this person uses", () => {
    const plan = planSlots(plate(), { models: [model(1)], details: [colored], filaments: FILE });
    expect(plan.slots).toEqual([
      { filament: "My PETG", color: "#ff0505" },
      { filament: "My PETG", color: "#00aaff" },
      { filament: "My PETG", color: "#00ff00" },
      { filament: "My PETG", color: "#0000ff" },
    ]);
    expect(plan.ask).toHaveLength(2);
    const { filament, paint } = broughtBy(model(1), colored, plan);
    expect(filament).toBe(1);
    expect(paint).toEqual({ supportEnforce: [3], supportBlock: [4], seamEnforce: [], seamBlock: [], colors: [[0, 2]], fine: { seam: { 5: [1, 0, 2, 0] }, color: { 1: [0, 2, 1, 0] } } });
  });

  it("keeps the slots of a plate in use: equal colours share one, the others are added", () => {
    const busy = plate();
    const plan = planSlots({ ...busy, objects: [{ ...model(9), filament: 1 } as PlateObject] }, { models: [model(1)], details: [colored], filaments: FILE });
    expect(plan.slots).toEqual([...busy.slots, { filament: "My PETG", color: "#00aaff" }]);
    expect(plan.ask).toBeUndefined();
    expect([plan.of("/a.3mf", 2), plan.of("/a.3mf", 4)]).toEqual([2, 5]);
  });

  it("follows the materials when the file mixes them", () => {
    const mixed = { "/a.3mf": [{ color: "#111111", material: "PLA" }, { color: "#FF0505", material: "PETG" }] };
    const d = details({ paint: { support: [], seam: [], fuzzy: [], color: [[0, 2]] } });
    const plan = planSlots(plate(), { models: [model(1)], details: [d], filaments: mixed });
    expect(plan.slots!.slice(0, 2).map((s) => s.filament)).toEqual(["Their PLA", "My PETG"]);
  });

  it("leaves colours out on a printer with one filament, and keeps the rest", () => {
    const one = { ...setup, machine: { ...machine, multiMaterial: false } } as PrinterSetup;
    const plan = planSlots(plate({ setup: one }), { models: [model(1)], details: [colored], filaments: FILE });
    const { filament, paint } = broughtBy(model(1), colored, plan);
    expect([plan.slots, filament, paint!.colors, paint!.supportEnforce]).toEqual([undefined, 1, [], [3]]);
    expect(paint!.fine).toEqual({ seam: { 5: [1, 0, 2, 0] } });
  });

  it("attaches the parts where the file had them", () => {
    const d = details({
      filament: 2,
      settings: { wall_loops: 4 },
      volumes: [
        { model: model(2, 20), kind: "part", filament: 4, settings: {} },
        { model: model(3, -5), kind: "modifier", filament: 0, settings: { wall_loops: 6 } },
      ],
    });
    const plan = planSlots(plate(), { models: [model(1)], details: [d], filaments: FILE });
    const { settings, volumes } = broughtBy(model(1), d, plan);
    expect(settings).toEqual({ wall_loops: 4 });
    expect(volumes!.map((v) => [v.id, v.kind, v.offset, v.filament])).toEqual([
      [2, "part", [20, 0, 0], 2],
      [3, "modifier", [-5, 0, 0], undefined],
    ]);
    expect(volumes![1]!.settings).toEqual({ wall_loops: 6 });
  });
});

describe("a piece in one colour", () => {
  it("uses the slot that has it, or gives it to the first one", () => {
    expect(planOneColor(plate(), "#fa0505").of("", 1)).toBe(2);
    const other = planOneColor(plate(), "#7a3fc4");
    expect(other.of("", 1)).toBe(1);
    expect(other.slots?.map((s) => s.color)).toEqual(["#7a3fc4", "#ff0000", "#00ff00", "#0000ff"]);
  });
});
