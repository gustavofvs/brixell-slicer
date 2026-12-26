import { describe, expect, it } from "vitest";
import type { CloudAceSlot } from "../printer/cloudApi";
import { choosePlace, guessPlaces, placeCount, slotsInPlaces, wrongMaterials, type AskedColor } from "./colorSlots";
import { colorsOf, initialState, reducer, type PlateObject, type SlicerState } from "./state";

const PLA = "Anycubic PLA @Kobra 4";
const PETG = "Anycubic PETG @Kobra 4";
const colors: AskedColor[] = [
  { filament: PLA, color: "#0e8a3c", name: "Green" },
  { filament: PETG, color: "#f1f0ec", name: "White" },
];
const spool = (index: number, material: string, color: [number, number, number], loaded = true): CloudAceSlot => ({ index, material, color, loaded, rfid: false });
const ace = [spool(0, "PETG", [0, 0, 0]), spool(1, "PETG", [240, 240, 240]), spool(2, "", [0, 0, 0], false), spool(3, "PLA", [20, 140, 60])];

describe("where each color of a project is", () => {
  it("starts from the project's order when the printer can't be read", () => {
    expect(guessPlaces(colors, [])).toEqual([0, 1]);
    expect(placeCount(colors, [])).toBe(4);
  });

  it("finds each color among the spools of the printer", () => {
    expect(guessPlaces(colors, ace)).toEqual([3, 1]);
    const slots = slotsInPlaces(colors, [3, 1], ace, colors, []);
    expect(slots.map((s) => s.filament)).toEqual([PLA, PETG, PLA, PLA]);
    expect(slots[3]).toEqual({ filament: PLA, color: "#148c3c" });
    expect(wrongMaterials(colors, [3, 1], ace)).toEqual([]);
    expect(wrongMaterials(colors, [0, 1], ace)).toEqual([{ color: 0, want: "PLA", has: "PETG" }]);
  });

  it("gives every color a place of its own", () => {
    const five = Array.from({ length: 5 }, () => colors[1]!);
    expect(new Set(guessPlaces(five, ace)).size).toBe(5);
    expect(choosePlace([0, 1], 0, 1)).toEqual([1, 0]);
    expect(choosePlace([0, 1], 0, 3)).toEqual([3, 1]);
  });
});

describe("placeSlots", () => {
  const part = (id: number, filament: number, extra = {}) =>
    ({ id, name: `o${id}`, filament, placement: { x: 0, y: 0, rotation: [0, 0, 0], scale: 1 }, footprint: { minX: 0, maxX: 0, minY: 0, maxY: 0, lift: 0, height: 0 }, ...extra }) as unknown as PlateObject;
  const loaded = (): SlicerState =>
    reducer(initialState(), {
      type: "projectLoaded",
      plates: [[part(1, 1, { paint: { colors: [[7, 2]], supports: [], seams: [] }, settings: { wall_filament: 2, wall_loops: 2 } })], [part(2, 2)]],
      marks: [{ colors: [{ z: 5, slot: 2 }] }, {}],
      process: "",
      overrides: { support_filament: 1 },
      slots: colors,
      flush: { volumes: [[0, 111], [222, 0]], multiplier: 1 },
    });

  it("moves parts, paint, settings, filament changes and purge together", () => {
    const next = reducer(loaded(), { type: "placeSlots", places: [3, 0], slots: slotsInPlaces(colors, [3, 0], [], colors, []) });
    const [one] = next.objects;
    expect(one!.filament).toBe(4);
    expect(one!.paint!.colors).toEqual([[7, 1]]);
    expect(one!.settings).toEqual({ wall_filament: 1, wall_loops: 2 });
    expect(next.plates[1]![0]!.filament).toBe(1);
    expect(colorsOf(next.slice)).toEqual([{ z: 5, slot: 1 }]);
    expect(next.overrides).toEqual({ support_filament: 4 });
    expect(next.slots.map((s) => s.filament)).toEqual([PETG, PLA, PLA, PLA]);
    expect(next.flush.volumes![3]![0]).toBe(111);
    expect(next.flush.volumes![0]![3]).toBe(222);
  });

  it("is one step to undo", () => {
    const before = loaded();
    const next = reducer(before, { type: "placeSlots", places: [1, 0], slots: [colors[1]!, colors[0]!] });
    expect(reducer(next, { type: "undo" }).objects[0]!.filament).toBe(1);
  });

  it("refuses two colors in one place", () => {
    const before = loaded();
    expect(reducer(before, { type: "placeSlots", places: [1, 1], slots: colors })).toBe(before);
  });
});
