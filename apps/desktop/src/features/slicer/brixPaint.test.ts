import { describe, expect, it } from "vitest";
import counts from "./brixColors.json";
import { brixPaint, brixSlots } from "./brixPaint";

describe("brixPaint", () => {
  it("takes the loaded colours closest to the mascot", () => {
    expect(brixSlots(["#1a1a1a", "#d95a1a", "#2563eb", "#ffffff"])).toEqual({ body: 4, base: 3, screen: 1 });
  });

  it("uses three different filaments when there are three", () => {
    const { body, base, screen } = brixSlots(["#ffffff", "#fefefe", "#ff0000"]);
    expect(new Set([body, base, screen]).size).toBe(3);
  });

  it("does not mix materials when three of one kind are loaded", () => {
    const colors = ["#2563eb", "#111111", "#cc2222", "#ffffff"];
    expect(brixSlots(colors)).toEqual({ body: 4, base: 1, screen: 2 });
    expect(brixSlots(colors, ["PLA", "PETG", "PETG", "PETG"])).toEqual({ body: 4, base: 3, screen: 2 });
  });

  it("paints everything but the body, and nothing with one filament", () => {
    expect(brixPaint(["#ffffff", "#2563eb", "#000000"]).paint.colors).toHaveLength(counts.base + counts.screen);
    expect(brixPaint(["#ff0000"])).toMatchObject({ filament: 1, paint: { colors: [] } });
  });
});
