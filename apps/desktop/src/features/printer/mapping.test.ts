import { describe, expect, it } from "vitest";
import type { CloudAceBox, CloudAceSlot } from "./cloudApi";
import { buildMapping, feedsNozzle, isOtherModel, jobName, materialOf, suggestSlots, usedFilaments } from "./mapping";

const slot = (index: number, material = "PLA", loaded = true): CloudAceSlot => ({ index, material, color: [index, 0, 0], loaded, rfid: false });

describe("ACE slot mapping", () => {
  it("lists only filaments with grams", () => {
    expect(usedFilaments([0, 4.5, 0, 2])).toEqual([
      { filament: 1, grams: 4.5 },
      { filament: 3, grams: 2 },
    ]);
    expect(usedFilaments([])).toEqual([{ filament: 0, grams: 0 }]);
  });

  it("tells another printer from the same one spelled differently", () => {
    const known = ["Anycubic Kobra 4", "Anycubic Kobra 3", "Anycubic Kobra 3 Max", "Bambu Lab A1"];
    expect(isOtherModel("Kobra 4 Combo", "Anycubic Kobra 4", known)).toBe(false);
    expect(isOtherModel("Anycubic Kobra 3", "Anycubic Kobra 4", known)).toBe(true);
    expect(isOtherModel("Kobra 3 Max", "Anycubic Kobra 3", known)).toBe(true);
    // One the app has never heard of is not held back.
    expect(isOtherModel("Kobra 9", "Anycubic Kobra 4", known)).toBe(false);
  });

  it("reads the material from a profile name", () => {
    expect(materialOf("Anycubic PETG @Anycubic Kobra 4 0.4 nozzle")).toBe("PETG");
    expect(materialOf("Generic pla")).toBe("PLA");
    expect(materialOf("Silk")).toBe("");
  });

  it("prefers the same slot number, then the same material, then any free slot", () => {
    const slots = [slot(0), slot(2, "PETG"), slot(3)];
    const used = usedFilaments([1, 1, 1]);
    expect(suggestSlots(used, slots, ["PLA", "PETG", "PLA"])).toEqual({ 0: 0, 1: 2, 2: 3 });
  });

  it("finds the spool with the color of the plate before going by its number", () => {
    const slots = [slot(0), { ...slot(1), color: [250, 250, 250] as [number, number, number] }, { ...slot(2), color: [220, 40, 30] as [number, number, number] }];
    const used = usedFilaments([1, 1]);
    expect(suggestSlots(used, slots, ["PLA", "PLA"], ["#e02a1e", "#ffffff"])).toEqual({ 0: 2, 1: 1 });
    // A color nothing on the ACE has: by number, without taking the spool of the other filament.
    expect(suggestSlots(used, slots, ["PLA", "PLA"], ["#00ff00", "#000000"])).toEqual({ 0: 1, 1: 0 });
  });

  it("only takes a spool from the nozzle the filament was sliced for", () => {
    const boxes = [
      { nozzle: 0, slots: [slot(0), slot(1)] },
      { nozzle: 1, slots: [slot(4), slot(5)] },
    ] as CloudAceBox[];
    const slots = boxes.flatMap((b) => b.slots);
    const used = usedFilaments([1, 1]);
    // Filament 1 on the left nozzle (box 4-5), filament 2 on the right one.
    const feeds = feedsNozzle(boxes, [0, 1]);
    const pick = suggestSlots(used, slots, ["PLA", "PLA"], [], feeds);
    expect(pick[0]).toBeGreaterThanOrEqual(4);
    expect(pick[1]).toBeLessThan(4);
    expect(buildMapping(used, slots, pick, [], feeds)).not.toBeNull();
    expect(buildMapping(used, slots, { 0: 0, 1: 1 }, [], feeds)).toBeNull();
    // A printer that doesn't say which nozzle a box feeds holds nothing back.
    expect(feedsNozzle([{ slots }] as CloudAceBox[], [0, 1])(0, slots[0]!)).toBe(true);
  });

  it("never gives two filaments the same slot", () => {
    const pick = suggestSlots(usedFilaments([1, 1]), [slot(0)], []);
    expect(pick).toEqual({ 0: 0 });
    expect(buildMapping(usedFilaments([1, 1]), [slot(0)], pick)).toBeNull();
    expect(buildMapping(usedFilaments([1, 1]), [slot(0), slot(1)], { 0: 1, 1: 1 })).toBeNull();
  });

  it("builds what the printer needs from the chosen slots", () => {
    const mapping = buildMapping(usedFilaments([3]), [slot(2, "PETG")], { 0: 2 });
    expect(mapping).toEqual([{ filament: 0, slot: 2, material: "PETG", color: [2, 0, 0], grams: 3 }]);
  });

  it("names the job after the first part", () => {
    expect(jobName(["vaso.stl", "x"])).toBe("vaso");
    expect(jobName([])).toBe("peca");
  });
});
