import { describe, expect, it } from "vitest";
import type { FilamentInfo } from "../slicer/types";
import { hexOf, pickFilament, slotsFromAce } from "./aceSync";
import type { PrinterDetail } from "./cloudApi";

const fil = (name: string, material: string, user = false) => ({ name, material, user }) as FilamentInfo;
const filaments = [
  fil("Anycubic PLA @Anycubic Kobra 4 0.4 nozzle", "PLA"),
  fil("Anycubic PLA Silk @Anycubic Kobra 4 0.4 nozzle", "PLA"),
  fil("Anycubic PETG @Anycubic Kobra 4 0.4 nozzle", "PETG"),
  fil("Generic PETG @Anycubic Kobra 4 0.4 nozzle", "PETG"),
  fil("Meu PETG", "PETG", true),
];

describe("ACE sync", () => {
  it("picks the Anycubic profile for the material the ACE reads", () => {
    expect(pickFilament("PETG", filaments, filaments[0]!.name)).toBe(filaments[2]!.name);
    expect(pickFilament("PLA Silk", filaments, undefined)).toBe(filaments[1]!.name);
    // The slot already has a profile of that material: keep the user's choice.
    expect(pickFilament("PETG", filaments, "Meu PETG")).toBe("Meu PETG");
    expect(pickFilament("XYZ", filaments, "Meu PETG")).toBe("Meu PETG");
  });

  it("turns the ACE into slots, keeping what the plate had in empty ones", () => {
    const detail = {
      printer: { id: 1, name: "Kobra", model: "", online: true, busy: false },
      ace: [
        {
          id: 9,
          slots: [
            { index: 1, material: "PETG", color: [0, 0, 0], loaded: true, rfid: true },
            { index: 0, material: "PLA", color: [126, 211, 33], loaded: true, rfid: true },
            { index: 2, material: "", color: [0, 0, 0], loaded: false, rfid: false },
            { index: 3, material: "PETG", color: [255, 0, 0], loaded: true, rfid: false },
          ],
        },
      ],
    } as PrinterDetail;
    const current = [0, 1, 2, 3].map((i) => ({ filament: filaments[0]!.name, color: `#00000${i}` }));
    const slots = slotsFromAce(detail, filaments, current, "x");
    expect(slots.map((s) => s.color)).toEqual(["#7ed321", "#000000", "#000002", "#ff0000"]);
    expect(slots.map((s) => s.filament)).toEqual([filaments[0]!.name, filaments[2]!.name, filaments[0]!.name, filaments[2]!.name]);
    expect(hexOf([300, -4, 15.6])).toBe("#ff0010");
  });

  it("brings the nozzle each box feeds, and the spool outside when no box feeds that one", () => {
    const one = (index: number) => [{ index, material: "PLA", color: [index, 0, 0], loaded: true, rfid: true }];
    const sync = (ace: unknown[]) => slotsFromAce({ ace } as PrinterDetail, filaments, [], filaments[0]!.name).map((s) => [s.color, s.nozzle]);
    // The printer counts from the right, the plate from the left.
    const right = { id: 0, nozzle: 0, slots: one(0) };
    const outsideLeft = { id: 254, nozzle: 1, external: true, slots: one(254) };
    expect(sync([right, outsideLeft])).toEqual([
      ["#000000", 1],
      ["#fe0000", 0],
    ]);
    const left = { id: 1, nozzle: 1, slots: one(4) };
    expect(sync([right, left, outsideLeft])).toEqual([
      ["#000000", 1],
      ["#040000", 0],
    ]);
    expect(sync([{ id: 0, slots: one(0) }])).toEqual([["#000000", undefined]]);
  });
});
