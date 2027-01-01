import { describe, expect, it } from "vitest";
import {
  allPlates,
  allSlices,
  changedOverrides,
  colorsOf,
  currentStrength,
  effectiveValues,
  idsInHistory,
  initialState,
  partGap,
  reducer,
  slotCount,
  usedSlotCount,
  usedSlots,
  type PlateObject,
} from "./state";
import type { PrinterSetup, SliceResult } from "./types";

const setup = {
  machine: { name: "m", bedSize: [260, 260], maxHeight: 260 },
  processes: [
    {
      name: "0.20",
      layerHeight: 0.2,
      values: { wall_loops: 2, layer_height: 0.2 },
    },
    {
      name: "0.12",
      layerHeight: 0.12,
      values: { wall_loops: 3, layer_height: 0.12 },
    },
  ],
  defaultProcess: "0.20",
  filaments: [],
  defaultFilament: "PLA",
  settings: [],
  strengths: [],
} as unknown as PrinterSetup;

const obj = (id: number, filament = 1): PlateObject =>
  ({
    id,
    name: `o${id}`,
    filament,
    placement: { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: 0, maxX: 0, minY: 0, maxY: 0, lift: 0, height: 0 },
  }) as unknown as PlateObject;

const result = {} as SliceResult;

describe("parts printed one at a time", () => {
  it("stand far enough apart for the head", () => {
    const s = { ...initialState(), setup: { ...setup, machine: { ...setup.machine, headRadius: 60 } }, process: "0.20" };
    expect(partGap(s, 5)).toBe(5);
    expect(partGap({ ...s, overrides: { print_sequence: "by object" } }, 5)).toBe(62);
  });

  it("drop the old error once something changes", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1), obj(2)] });
    s = reducer(s, { type: "sliceStarted", at: 1 });
    s = reducer(s, { type: "sliceFailed", at: 1, error: { code: "tooCloseInTurns", detail: "a\nb" } });
    expect(s.slice.status).toBe("error");
    s = reducer(s, { type: "placeMany", places: [{ id: 1, placement: { ...obj(1).placement, x: 90 }, footprint: obj(1).footprint }] });
    expect(s.slice.status).toBe("idle");
  });
});

describe("slicer state", () => {
  it("keeps a part's own settings and volumes, and their models alive", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    const volume = { ...obj(7), kind: "modifier", offset: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], settings: { sparse_infill_density: 50 } };
    s = reducer(s, { type: "setObjectExtras", id: 1, extras: { settings: { wall_loops: 4 }, volumes: [volume as never] } });
    expect(s.objects[0]?.settings).toEqual({ wall_loops: 4 });
    expect(s.objects[0]?.volumes?.[0]?.kind).toBe("modifier");
    expect(idsInHistory(s).has(7)).toBe(true);
    s = reducer(s, { type: "undo" });
    expect(s.objects[0]?.volumes).toBeUndefined();
    // The model stays while the redo can bring it back.
    expect(idsInHistory(s).has(7)).toBe(true);
  });

  it("undoes new places and the settings that came with them together", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    const { placement, footprint } = obj(1);
    s = reducer(s, { type: "placeMany", places: [{ id: 1, placement: { ...placement, x: 50 }, footprint }], values: { enable_support: true } });
    expect(s.overrides).toEqual({ enable_support: true });
    s = reducer(s, { type: "undo" });
    expect(s.overrides).toEqual({});
    expect(s.objects[0]?.placement.x).toBe(0);
  });

  it("moves the parts to the same place on another printer's bed and asks to slice again", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup });
    s = reducer(s, { type: "objectsAdded", objects: [{ ...obj(1), placement: { x: 130, y: 100, rotation: [0, 0, 0], scale: 1 } }] });
    s = reducer(s, { type: "sliceStarted", at: 1 });
    s = reducer(s, { type: "sliceDone", result, at: 1 });
    const mini = { ...setup, machine: { ...setup.machine, name: "mini", bedSize: [180, 180] as [number, number] } };
    s = reducer(s, { type: "setupLoaded", setup: mini });
    expect(s.objects[0]?.placement).toMatchObject({ x: 90, y: 60 });
    expect(s.slice).toMatchObject({ status: "done", stale: true });
    // Its own setup read again moves nothing.
    expect(reducer(s, { type: "setupLoaded", setup: mini }).objects[0]?.placement).toMatchObject({ x: 90, y: 60 });
  });

  it("fills four ACE slots and the default preset on setup", () => {
    const s = reducer(initialState(), { type: "setupLoaded", setup });
    expect(s.process).toBe("0.20");
    expect(s.slots).toHaveLength(4);
    expect(s.slots.every((slot) => slot.filament === "PLA")).toBe(true);
  });

  it("falls back to the defaults when a chosen profile is gone", () => {
    const withFilaments = { ...setup, filaments: [{ name: "PLA" }, { name: "Meu PETG" }] } as unknown as PrinterSetup;
    let s = reducer(initialState(), { type: "setupLoaded", setup: withFilaments });
    s = reducer(s, { type: "setSlot", slot: 1, patch: { filament: "Meu PETG" } });
    s = reducer(s, { type: "setProcess", process: "0.12" });
    s = reducer(s, { type: "setupLoaded", setup: withFilaments });
    expect(s.slots[1]!.filament).toBe("Meu PETG");
    expect(s.process).toBe("0.12");
    // The user deleted their PETG and the 0.12 preset.
    const after = { ...withFilaments, filaments: [{ name: "PLA" }], processes: [setup.processes[0]] } as unknown as PrinterSetup;
    s = reducer(s, { type: "setupLoaded", setup: after });
    expect(s.slots[1]!.filament).toBe("PLA");
    expect(s.process).toBe("0.20");
  });

  it("marks the slice stale when the plate or settings change", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup });
    s = reducer(s, { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, { type: "sliceDone", result });
    expect(s.slice).toEqual({ status: "done", result, stale: false });
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 4 });
    expect(s.slice).toMatchObject({ stale: true });
  });

  it("does not mark stale for selection or view changes", () => {
    let s = reducer(initialState(), { type: "sliceDone", result });
    s = reducer(s, { type: "select", id: 1 });
    s = reducer(s, { type: "setView", view: "preview" });
    expect(s.slice).toMatchObject({ stale: false });
  });

  it("merges preset values and overrides, and reports real changes only", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup });
    s = reducer(s, {
      type: "setOverrides",
      values: { wall_loops: 2, layer_height: 0.16 },
    });
    expect(effectiveValues(s)).toEqual({ wall_loops: 2, layer_height: 0.16 });
    expect(changedOverrides(s)).toEqual({ layer_height: 0.16 });
    s = reducer(s, { type: "clearOverride", id: "layer_height" });
    expect(effectiveValues(s).layer_height).toBe(0.2);
  });

  it("removes objects and clears the selection", () => {
    let s = reducer(initialState(), {
      type: "objectsAdded",
      objects: [obj(1), obj(2, 3)],
    });
    expect(s.selectedId).toBe(2);
    expect(usedSlotCount(s.objects)).toBe(3);
    s = reducer(s, { type: "remove", id: 2 });
    expect(s.selectedId).toBeNull();
    expect(s.objects.map((o) => o.id)).toEqual([1]);
  });

  it("goes back to preparing when slicing fails", () => {
    let s = reducer(initialState(), { type: "setView", view: "preview" });
    s = reducer(s, {
      type: "sliceFailed",
      error: { code: "outsideBed", detail: "x" },
    });
    expect(s.view).toBe("prepare");
    expect(s.slice.status).toBe("error");
  });
});

describe("currentStrength", () => {
  const strengths = [
    {
      id: "light" as const,
      values: { wall_loops: 2, sparse_infill_density: 10 },
    },
    {
      id: "strong" as const,
      values: { wall_loops: 4, sparse_infill_density: 30 },
    },
  ];
  it("finds the level whose values all match", () => {
    expect(currentStrength({ wall_loops: 4, sparse_infill_density: 30, x: 1 }, strengths)).toBe("strong");
  });
  it("returns null when the values are mixed", () => {
    expect(currentStrength({ wall_loops: 4, sparse_infill_density: 10 }, strengths)).toBeNull();
  });
});

describe("undo and redo", () => {
  const base = () => reducer(initialState(), { type: "setupLoaded", setup });

  it("brings back a removed part and redoes the removal", () => {
    let s = reducer(base(), {
      type: "objectsAdded",
      objects: [obj(1), obj(2)],
    });
    s = reducer(s, { type: "remove", id: 1 });
    expect(s.objects.map((o) => o.id)).toEqual([2]);
    expect(idsInHistory(s).has(1)).toBe(true);
    s = reducer(s, { type: "undo" });
    expect(s.objects.map((o) => o.id)).toEqual([1, 2]);
    s = reducer(s, { type: "redo" });
    expect(s.objects.map((o) => o.id)).toEqual([2]);
  });

  it("merges quick repeats on the same setting into one step", () => {
    let s = base();
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 3 });
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 4 });
    s = reducer(s, {
      type: "setOverride",
      id: "sparse_infill_density",
      value: "20%",
    });
    expect(s.history.past).toHaveLength(2);
    s = reducer(s, { type: "undo" });
    expect(s.overrides).toEqual({ wall_loops: 4 });
    s = reducer(s, { type: "undo" });
    expect(s.overrides).toEqual({});
  });

  it("undoes copies and the part that made room for them together", () => {
    let s = reducer(base(), { type: "objectsAdded", objects: [obj(1)] });
    const before = s.objects[0]!;
    const placement = { ...before.placement, x: before.placement.x + 30 };
    s.history.last = null;
    s = reducer(s, { type: "objectsAdded", objects: [obj(2), obj(3)], moved: { id: 1, placement, footprint: before.footprint } });
    expect(s.objects.map((o) => o.id)).toEqual([1, 2, 3]);
    expect(s.objects[0]!.placement).toEqual(placement);
    s = reducer(s, { type: "undo" });
    expect(s.objects).toEqual([before]);
  });

  it("ignores selection and view changes, and a new change clears redo", () => {
    let s = reducer(base(), { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, { type: "select", id: null });
    s = reducer(s, { type: "setView", view: "preview" });
    expect(s.history.past).toHaveLength(1);
    s = reducer(s, { type: "undo" });
    expect(s.objects).toEqual([]);
    expect(s.selectedId).toBeNull();
    s = reducer(s, { type: "setObjectFilament", ids: [1], filament: 2 });
    s = reducer(s, { type: "objectsAdded", objects: [obj(3)] });
    expect(s.history.future).toEqual([]);
    expect(reducer(s, { type: "redo" })).toBe(s);
  });
});

describe("selecting several parts", () => {
  const plate = () => reducer(reducer(initialState(), { type: "setupLoaded", setup }), { type: "objectsAdded", objects: [obj(1), obj(2), obj(3)] });

  it("adds and removes parts with a modifier click, and selects all", () => {
    let s = reducer(plate(), { type: "select", id: 1 });
    expect(s.selection).toEqual([1]);
    s = reducer(s, { type: "select", id: 3, additive: true });
    expect(s.selection).toEqual([1, 3]);
    expect(s.selectedId).toBe(3);
    s = reducer(s, { type: "select", id: 3, additive: true });
    expect(s.selection).toEqual([1]);
    expect(s.selectedId).toBe(1);
    s = reducer(s, { type: "selectAll" });
    expect(s.selection).toEqual([1, 2, 3]);
    s = reducer(s, { type: "select", id: null });
    expect(s.selection).toEqual([]);
  });

  it("selects with a box, replacing or adding to the selection", () => {
    let s = reducer(plate(), { type: "select", id: 1 });
    s = reducer(s, { type: "selectMany", ids: [2, 3] });
    expect(s.selection).toEqual([2, 3]);
    expect(s.selectedId).toBe(3);
    s = reducer(s, { type: "select", id: 1 });
    s = reducer(s, { type: "selectMany", ids: [1, 2], additive: true });
    expect(s.selection).toEqual([1, 2]);
    s = reducer(s, { type: "selectMany", ids: [] });
    expect(s.selection).toEqual([]);
    expect(s.selectedId).toBeNull();
  });

  it("removes every selected part in one undo step", () => {
    let s = reducer(plate(), { type: "select", id: 1 });
    s = reducer(s, { type: "select", id: 2, additive: true });
    s = reducer(s, { type: "removeMany", ids: s.selection });
    expect(s.objects.map((o) => o.id)).toEqual([3]);
    expect(s.selection).toEqual([]);
    s = reducer(s, { type: "undo" });
    expect(s.objects.map((o) => o.id)).toEqual([1, 2, 3]);
    expect(s.selection).toEqual([1, 2]);
  });
});

describe("slots named by settings", () => {
  const four = () => reducer(reducer(initialState(), { type: "setupLoaded", setup }), { type: "objectsAdded", objects: [obj(1)] });

  it("sends the slot chosen for supports or for a part's walls", () => {
    let s = four();
    expect(slotCount(s, s.objects)).toBe(1);
    s = reducer(s, { type: "setOverride", id: "support_interface_filament", value: 3 });
    expect(slotCount(s, s.objects)).toBe(3);
    s = reducer(s, { type: "setObjectExtras", id: 1, extras: { settings: { wall_filament: 4 } } });
    expect(slotCount(s, s.objects)).toBe(4);
  });

  it("follows the slots when one is taken away", () => {
    let s = reducer(four(), { type: "setOverride", id: "support_filament", value: 4 });
    s = reducer(s, { type: "setOverride", id: "support_interface_filament", value: 2 });
    s = reducer(s, { type: "setObjectExtras", id: 1, extras: { settings: { wall_filament: 3, wall_loops: 5 } } });
    s = reducer(s, { type: "sliceDone", result });
    s = reducer(s, { type: "setColorChanges", colors: [{ z: 5, slot: 3 }] });
    s = reducer(s, { type: "removeSlot", slot: 1 });
    expect(s.overrides).toEqual({ support_filament: 3 });
    expect(s.objects[0]!.settings).toEqual({ wall_filament: 2, wall_loops: 5 });
    expect(colorsOf(s.slice)).toEqual([{ z: 5, slot: 2 }]);
  });

  it("follows the filaments of attached parts when slots move", () => {
    const part = (id: number, kind: string, filament?: number) => ({ id, kind, filament, settings: {} }) as never;
    let s = reducer(four(), { type: "setObjectExtras", id: 1, extras: { volumes: [part(7, "part", 4), part(8, "part"), part(9, "negative", 3)] } });
    const own = s.objects[0]!.filament;
    expect(usedSlots([s.objects[0]!])).toEqual([...new Set([own, 4])].sort());
    s = reducer(s, { type: "removeSlot", slot: 2 });
    expect(s.objects[0]!.volumes!.map((v) => v.filament)).toEqual([3, undefined, 1]);
  });

  it("keeps the slots parts print with when the printer reports fewer spools", () => {
    let s = reducer(four(), { type: "addSlot" });
    s = reducer(s, { type: "setObjectFilament", ids: [1], filament: 5 });
    s = reducer(s, { type: "syncSlots", slots: [{ filament: "PETG", color: "#111111" }] });
    expect(s.slots).toHaveLength(5);
    expect(s.slots[0]!.filament).toBe("PETG");
  });
});

describe("filaments and presets that are gone", () => {
  const list = (names: [string, string][]) => ({ ...setup, defaultFilament: "PLA", filaments: names.map(([name, material]) => ({ name, material })) }) as unknown as PrinterSetup;
  const vendor: [string, string][] = [["PLA", "PLA"], ["Generic PETG", "PETG"], ["Generic PLA-CF", "PLA-CF"]];

  it("puts the same material in the slot, never another one while it has it", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup: list([...vendor, ["Meu azul", "PETG"]]) });
    s = reducer(s, { type: "setSlot", slot: 1, patch: { filament: "Meu azul" } });
    s = reducer(s, { type: "sliceDone", result });
    s = reducer(s, { type: "setupLoaded", setup: list(vendor) });
    expect(s.slots[1]!.filament).toBe("Generic PETG");
    expect(s.slice).toMatchObject({ stale: true });
  });

  it("opens a project from another computer with a filament it has", () => {
    const opened = reducer(reducer(initialState(), { type: "setupLoaded", setup: list(vendor) }), {
      type: "projectLoaded",
      plates: [[obj(7)]],
      process: "Preset de outro computador",
      overrides: {},
      slots: ["PETG do João @Outra", "Fibra PLA-CF", "Azul"].map((filament) => ({ filament, color: "#000000" })),
    });
    expect(opened.slots.map((slot) => slot.filament)).toEqual(["Generic PETG", "Generic PLA-CF", "PLA"]);
    expect(opened.process).toBe("0.20");
  });

  it("asks to slice again when a profile in use is saved over", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup: list(vendor) });
    s = reducer(s, { type: "sliceDone", result });
    expect(reducer(s, { type: "setupLoaded", setup: list(vendor), edited: "Generic PETG" }).slice).toMatchObject({ stale: false });
    expect(reducer(s, { type: "setupLoaded", setup: list(vendor), edited: "PLA" }).slice).toMatchObject({ stale: true });
  });
});

describe("opening a project", () => {
  it("replaces the plate and settings, and undo brings the old plate back", () => {
    let s = reducer(reducer(initialState(), { type: "setupLoaded", setup }), { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, {
      type: "projectLoaded",
      plates: [[obj(7, 2)]],
      process: "0.12",
      overrides: { wall_loops: 4 },
      slots: [{ filament: "PETG", color: "#000000" }],
    });
    expect(s.objects.map((o) => o.id)).toEqual([7]);
    expect(s.process).toBe("0.12");
    expect(s.slots[0]).toEqual({ filament: "PETG", color: "#000000" });
    // The part prints with slot 2, so the plate keeps a second slot.
    expect(s.slots).toHaveLength(2);
    s = reducer(s, { type: "undo" });
    expect(s.objects.map((o) => o.id)).toEqual([1]);
    expect(s.overrides).toEqual({});
  });
});

describe("a recipe of Brix", () => {
  const places = [{ id: 1, placement: { ...obj(1).placement, x: 9 }, footprint: obj(1).footprint }];

  it("goes in as one step with its slice, over what he decides and nothing else", () => {
    let s = reducer({ ...initialState(), objects: [obj(1)] }, { type: "setupLoaded", setup });
    s = reducer(s, { type: "setOverrides", values: { wall_loops: 6, fuzzy_skin: "external" } });
    const next = reducer(s, { type: "useRecipe", process: "0.12", values: { ironing_type: "top" }, tuning: { PETG: { nozzle_temperature: 245 } }, places, result });
    expect(next.process).toBe("0.12");
    expect(next.overrides).toEqual({ fuzzy_skin: "external", ironing_type: "top" });
    expect(next.tuning).toEqual({ PETG: { nozzle_temperature: 245 } });
    expect(next.objects[0]!.placement.x).toBe(9);
    expect(next.slice).toMatchObject({ status: "done", stale: false });
    expect(next.view).toBe("preview");

    const undone = reducer(next, { type: "undo" });
    expect(undone.process).toBe("0.20");
    expect(undone.overrides).toEqual({ wall_loops: 6, fuzzy_skin: "external" });
    expect(undone.tuning).toEqual({});
    expect(undone.objects[0]!.placement.x).toBe(0);
  });
});

describe("cutting", () => {
  it("puts the pieces in place of the part, in one undo step", () => {
    let s = reducer(reducer(initialState(), { type: "setupLoaded", setup }), { type: "objectsAdded", objects: [obj(1), obj(2)] });
    s = reducer(s, { type: "setTool", tool: "cut" });
    s = reducer(s, { type: "cutDone", id: 1, parts: [obj(3), obj(4)] });
    expect(s.objects.map((o) => o.id)).toEqual([2, 3, 4]);
    expect(s.selection).toEqual([3, 4]);
    expect(s.tool).toBe("move");
    s = reducer(s, { type: "undo" });
    expect(s.objects.map((o) => o.id)).toEqual([1, 2]);
  });
});

describe("several plates", () => {
  const start = () => reducer(reducer(initialState(), { type: "setupLoaded", setup }), { type: "objectsAdded", objects: [obj(1), obj(2)] });

  it("adds a plate, keeps each plate's parts and switches between them", () => {
    let s = reducer(start(), { type: "addPlate" });
    expect(s.plate).toBe(1);
    expect(s.objects).toEqual([]);
    s = reducer(s, { type: "objectsAdded", objects: [obj(3)] });
    s = reducer(s, { type: "selectPlate", index: 0 });
    expect(s.objects.map((o) => o.id)).toEqual([1, 2]);
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[1, 2], [3]]);
    expect(s.selection).toEqual([]);
  });

  it("moves parts to another plate and removes a plate in one undo step", () => {
    let s = reducer(start(), { type: "addPlate" });
    s = reducer(s, { type: "selectPlate", index: 0 });
    s = reducer(s, { type: "moveToPlate", ids: [2], plate: 1 });
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[1], [2]]);
    s = reducer(s, { type: "removePlate", index: 0 });
    expect(s.plates).toHaveLength(1);
    expect(s.objects.map((o) => o.id)).toEqual([2]);
    expect(idsInHistory(s)).toEqual(new Set([1, 2]));
    s = reducer(s, { type: "undo" });
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[1], [2]]);
  });

  it("finds a free spot for a moved part where another one already is", () => {
    const machine = { bedSize: [200, 200] } as unknown as PrinterSetup["machine"];
    const footprint = { minX: -10, maxX: 10, minY: -10, maxY: 10, lift: 0, height: 20 };
    const at = (id: number, x: number): PlateObject => ({ ...obj(id), footprint, placement: { x, y: 100, rotation: [0, 0, 0], scale: 1 } });
    const s = { ...start(), setup: { machine } as PrinterSetup, objects: [at(1, 100), at(2, 40)] };
    const [stays, there] = allPlates(reducer({ ...s, plates: [s.objects, [at(3, 100)]], plateSlices: [s.slice, s.slice] }, { type: "moveToPlate", ids: [1, 2], plate: 1 }));
    expect(stays).toEqual([]);
    const xs = there!.map((o) => o.placement);
    expect(xs[2]).toMatchObject({ x: 40, y: 100 });
    expect(Math.max(Math.abs(xs[1]!.x - 100), Math.abs(xs[1]!.y - 100))).toBeGreaterThanOrEqual(20);
  });

  it("moves parts to a new plate", () => {
    const s = reducer(start(), { type: "moveToPlate", ids: [1], plate: 1 });
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[2], [1]]);
    expect(s.plate).toBe(0);
  });

  it("drops a part where it was let go on another plate, and goes along", () => {
    let s = reducer(start(), { type: "addPlate" });
    s = reducer(s, { type: "selectPlate", index: 0 });
    s = reducer(s, { type: "moveToPlate", ids: [1], plate: 1, spots: { 1: { x: 33, y: 44 } }, open: true });
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[2], [1]]);
    expect(s.plate).toBe(1);
    expect(s.selectedId).toBe(1);
    expect(s.objects[0]!.placement).toMatchObject({ x: 33, y: 44 });
    // Each move is an undo step of its own.
    s = reducer(s, { type: "undo" });
    expect(s.plate).toBe(0);
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[1, 2], []]);
  });

  it("moves parts of a plate that is not open", () => {
    let s = reducer(start(), { type: "sliceDone", result });
    s = reducer(s, { type: "addPlate" });
    // Around their own plate: nothing else goes out of date.
    const around = reducer(s, { type: "moveToPlate", ids: [2], plate: 0, from: 0, spots: { 2: { x: 7, y: 8 } }, open: true });
    expect(around.plate).toBe(0);
    expect(around.objects.map((o) => o.id)).toEqual([1, 2]);
    expect(around.objects[1]!.placement).toMatchObject({ x: 7, y: 8 });
    expect(around.slice).toMatchObject({ status: "done", stale: true });
    // Over to the open one.
    const over = reducer(s, { type: "moveToPlate", ids: [2], plate: 1, from: 0, open: true });
    expect(allPlates(over).map((p) => p.map((o) => o.id))).toEqual([[1], [2]]);
    expect(allSlices(over)[0]).toMatchObject({ status: "done", stale: true });
    expect(over.selection).toEqual([2]);
  });

  it("selects the part that was clicked on a closed plate", () => {
    let s = reducer(start(), { type: "addPlate" });
    s = reducer(s, { type: "selectPlate", index: 0, part: 2 });
    expect([s.plate, s.selectedId, s.selection]).toEqual([0, 2, [2]]);
  });

  it("keeps each plate's slice when switching, and slices plates in the background", () => {
    let s = reducer(start(), { type: "sliceDone", result });
    s = reducer(s, { type: "addPlate" });
    expect(s.slice.status).toBe("idle");
    s = reducer(s, { type: "objectsAdded", objects: [obj(3)] });
    s = reducer(s, { type: "selectPlate", index: 0 });
    expect(s.slice).toEqual({ status: "done", result, stale: false });
    s = reducer(s, { type: "plateSliceStarted", plate: 1, at: 1 });
    expect(allSlices(s)[1]!.status).toBe("slicing");
    s = reducer(s, { type: "sliceDone", result, at: 1 });
    expect(s.view).toBe("prepare");
    s = reducer(s, { type: "moveToPlate", ids: [1], plate: 1 });
    expect(allSlices(s).map((sl) => sl.status === "done" && sl.stale)).toEqual([true, true]);
  });

  it("empties the last plate instead of removing it", () => {
    const s = reducer(start(), { type: "removePlate", index: 0 });
    expect(s.plates).toHaveLength(1);
    expect(s.objects).toEqual([]);
  });

  it("opens a project's plates", () => {
    const s = reducer(start(), { type: "projectLoaded", plates: [[obj(5)], [obj(6), obj(7)]], process: "", overrides: {}, slots: [] });
    expect(s.plate).toBe(0);
    expect(s.objects.map((o) => o.id)).toEqual([5]);
    expect(allPlates(s)[1]!.map((o) => o.id)).toEqual([6, 7]);
  });

  it("imports multiple plates in one undoable step and repairs a model", () => {
    let s = reducer(start(), {
      type: "platesImported",
      plates: [[obj(10)], [obj(11)]],
    });
    expect(s.view).toBe("prepare");
    expect(allPlates(s).map((p) => p.map((o) => o.id))).toEqual([[10], [11]]);

    // The repaired shape is a model of its own: undo goes back to the old one.
    const repairedModel = { ...obj(20), name: "repaired" };
    s = reducer(s, { type: "modelRepaired", id: 10, model: repairedModel, footprint: obj(10).footprint });
    expect(s.objects[0]).toMatchObject({ id: 20, name: "repaired" });
    expect(s.selection).toEqual([20]);
    expect(idsInHistory(s)).toContain(10);

    s = reducer(s, { type: "undo" });
    expect(s.objects[0]!.id).toBe(10);
    expect(s.objects[0]!.name).not.toBe("repaired");
  });
});

describe("a slice still running", () => {
  const two = () => reducer(initialState(), { type: "objectsAdded", objects: [obj(1), obj(2)] });
  const slicing = () => reducer(two(), { type: "sliceStarted", at: 5 });

  it("arrives out of date when something changed meanwhile", () => {
    for (const change of [
      { type: "setOverride", id: "wall_loops", value: 4 },
      { type: "remove", id: 2 },
      { type: "undo" },
    ] as const) {
      const s = reducer(reducer(slicing(), change), { type: "sliceDone", result, at: 5 });
      expect(s.slice).toMatchObject({ status: "done", stale: true });
    }
    expect(reducer(slicing(), { type: "sliceDone", result, at: 5 }).slice).toMatchObject({ stale: false });
  });

  it("lands on the plate it was made for", () => {
    let s = reducer(slicing(), { type: "addPlate" });
    s = reducer(s, { type: "sliceDone", result, at: 5 });
    expect(s.plate).toBe(1);
    expect(allSlices(s).map((sl) => sl.status)).toEqual(["done", "idle"]);
    // Undo took the plates apart meanwhile: the result belongs to none of them.
    s = reducer(slicing(), { type: "addPlate" });
    s = reducer(s, { type: "undo" });
    s = reducer(s, { type: "sliceDone", result, at: 5 });
    expect(allSlices(s).map((sl) => sl.status)).toEqual(["idle"]);
  });

  it("swapping by hand puts the slices out of date and stays when the project tab changes", () => {
    let s = reducer(initialState(), { type: "sliceStarted", at: 0 });
    s = reducer(s, { type: "sliceDone", result: { summary: { maxZ: 5 } } as never });
    const tab = s;
    s = reducer(s, { type: "setManualSwap", on: true });
    expect(s.slice).toMatchObject({ status: "done", stale: true });
    const back = reducer(s, { type: "restoreSession", session: tab });
    expect(back.manualSwap).toBe(true);
    expect(back.slice).toMatchObject({ stale: true });
  });

  it("keeps the pauses when cancelled", () => {
    let s = reducer(two(), { type: "sliceDone", result });
    s = reducer(s, { type: "setPauses", pauses: [3] });
    s = reducer(s, { type: "sliceStarted", at: 9 });
    s = reducer(s, { type: "sliceCancelled", at: 9 });
    expect(s.slice).toEqual({ status: "idle", pauses: [3] });
  });
});

describe("every plate", () => {
  it("goes out of date when a setting changes", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, { type: "sliceDone", result });
    s = reducer(s, { type: "addPlate" });
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 4 });
    expect(allSlices(s)[0]).toMatchObject({ status: "done", stale: true });
  });

  it("keeps its own slice when parts are imported on another", () => {
    let s = reducer(initialState(), { type: "objectsAdded", objects: [obj(1)] });
    s = reducer(s, { type: "addPlate" });
    s = reducer(s, { type: "sliceDone", result });
    s = reducer(s, { type: "platesImported", plates: [[obj(1)], [obj(2)]], plate: 1 });
    expect(s.plate).toBe(1);
    expect(s.objects.map((o) => o.id)).toEqual([2]);
    expect(allSlices(s).map((sl) => sl.status)).toEqual(["idle", "done"]);
  });
});

describe("tabs on different printers", () => {
  it("keep their own printer, and get the open one's profiles when it is the same", () => {
    const other = { ...setup, machine: { ...setup.machine, name: "other" } } as PrinterSetup;
    const a = reducer(initialState(), { type: "setupLoaded", setup });
    const b = reducer(a, { type: "setupLoaded", setup: other });
    expect(reducer(b, { type: "restoreSession", session: a }).setup).toBe(setup);
    const fewer = { ...setup, processes: [setup.processes[1]!], defaultProcess: "0.12" } as PrinterSetup;
    const back = reducer({ ...b, setup: fewer }, { type: "restoreSession", session: a });
    expect(back.setup).toBe(fewer);
    expect(back.process).toBe("0.12");
  });
});

describe("filament changes by layer", () => {
  it("adds, replaces and removes a change at a height", async () => {
    const { setColorChange, usedSlotCount } = await import("./state");
    let c = setColorChange([], 5, 2);
    c = setColorChange(c, 2, 3);
    expect(c).toEqual([
      { z: 2, slot: 3 },
      { z: 5, slot: 2 },
    ]);
    c = setColorChange(c, 5.001, 4);
    expect(c).toEqual([
      { z: 2, slot: 3 },
      { z: 5.001, slot: 4 },
    ]);
    expect(setColorChange(c, 2, null)).toEqual([{ z: 5.001, slot: 4 }]);
    // The slicer needs every slot up to the highest one used.
    expect(usedSlotCount([], c)).toBe(4);
    const painted = { ...obj(1), paint: { supportEnforce: [], supportBlock: [], seamEnforce: [], seamBlock: [], colors: [[0, 3]] } } as PlateObject;
    expect(usedSlotCount([painted])).toBe(3);
  });
});

describe("ACE slots", () => {
  const ready = () => reducer(initialState(), { type: "setupLoaded", setup });

  it("adds, copies and removes slots, moving parts off a removed one", () => {
    let s = ready();
    expect(s.slots).toHaveLength(4);
    s = reducer(s, { type: "addSlot", copy: 1 });
    expect(s.slots).toHaveLength(5);
    expect(s.slots[4]).toEqual(s.slots[1]);
    s = reducer(s, { type: "objectsAdded", objects: [obj(1, 2), obj(2, 3), obj(3, 5)] });
    s = reducer(s, { type: "removeSlot", slot: 1 });
    expect(s.slots).toHaveLength(4);
    expect(s.objects.map((o) => o.filament)).toEqual([1, 2, 4]);
  });

  it("keeps between one and eight slots", () => {
    let s = ready();
    for (let i = 0; i < 10; i++) s = reducer(s, { type: "addSlot" });
    expect(s.slots).toHaveLength(8);
    for (let i = 0; i < 10; i++) s = reducer(s, { type: "removeSlot", slot: 0 });
    expect(s.slots).toHaveLength(1);
  });

  it("takes the slots the ACE reports and drops a removed slot from the purge matrix", () => {
    let s = ready();
    s = reducer(s, {
      type: "setFlush",
      flush: {
        volumes: [
          [0, 1, 2],
          [3, 0, 4],
          [5, 6, 0],
        ],
        multiplier: 1.5,
      },
    });
    s = reducer(s, { type: "removeSlot", slot: 1 });
    expect(s.flush.volumes).toEqual([
      [0, 2],
      [5, 0],
    ]);
    s = reducer(s, { type: "syncSlots", slots: [{ filament: "PETG", color: "#000000" }] });
    expect(s.slots).toEqual([{ filament: "PETG", color: "#000000" }]);
  });

  it("brings the purge matrix back with the slot it belongs to", () => {
    let s = ready();
    const flush = { volumes: [[0, 1], [2, 0]], multiplier: 2 };
    s = reducer(s, { type: "setFlush", flush });
    const edited = s;
    s = reducer(s, { type: "removeSlot", slot: 0 });
    s = reducer(s, { type: "undo" });
    expect([s.flush, s.slots]).toEqual([flush, edited.slots]);
    s = reducer(s, { type: "undo" });
    expect(s.flush.volumes).toBeNull();
  });

  it("drops heights and widths of another nozzle, and only those", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup });
    s = reducer(s, { type: "setOverrides", values: { layer_height: 0.18, initial_layer_line_width: 0.5, wall_loops: 4 } });
    const other = (nozzleDiameter: number): PrinterSetup => ({ ...setup, machine: { ...setup.machine, name: "Other", nozzleDiameter } });
    expect(reducer(s, { type: "setupLoaded", setup: other(setup.machine.nozzleDiameter) }).overrides).toEqual(s.overrides);
    expect(reducer(s, { type: "setupLoaded", setup: other(0.8) }).overrides).toEqual({ wall_loops: 4 });
  });

  it("drops a layer height set by hand when a level is picked for its layer height", () => {
    let s = reducer(initialState(), { type: "setupLoaded", setup });
    s = reducer(s, { type: "setOverrides", values: { layer_height: 0.18, wall_loops: 4 } });
    expect(reducer(s, { type: "setProcess", process: "0.12" }).overrides).toEqual({ layer_height: 0.18, wall_loops: 4 });
    expect(reducer(s, { type: "setProcess", process: "0.12", level: true }).overrides).toEqual({ wall_loops: 4 });
  });

  it("uses a whole setup in one undo step, changing only the slots of its material", () => {
    let s = ready();
    const filaments = [
      { name: "PLA A", material: "PLA" },
      { name: "PLA B", material: "PLA" },
      { name: "PETG", material: "PETG" },
    ];
    s = { ...s, setup: { ...s.setup!, filaments: filaments as PrinterSetup["filaments"] } };
    s = reducer(s, { type: "syncSlots", slots: [{ filament: "PLA A", color: "#ffffff" }, { filament: "PETG", color: "#000000" }] });
    s = reducer(s, { type: "setOverride", id: "wall_loops", value: 5 });
    const before = s;
    s = reducer(s, { type: "useSetup", process: "0.12", filament: "PLA B" });
    expect([s.process, s.overrides]).toEqual(["0.12", {}]);
    expect(s.slots.map((x) => x.filament)).toEqual(["PLA B", "PETG"]);
    s = reducer(s, { type: "undo" });
    expect([s.process, s.overrides, s.slots]).toEqual([before.process, before.overrides, before.slots]);
  });
});
