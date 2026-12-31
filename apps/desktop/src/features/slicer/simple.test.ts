import { describe, expect, it } from "vitest";
import { ADHESION_CHOICES, keepSupportChoice, matchChoice, presetKind, qualityLevels, SUPPORT_CHOICES } from "./simple";
import type { ProcessInfo } from "./types";

const p = (name: string, layerHeight: number, user = false): ProcessInfo => ({ name, layerHeight, values: {}, user });

describe("simple mode", () => {
  it("keeps the bundled presets in the levels when the user saved their own", () => {
    const levels = qualityLevels([p("Minha 0.20", 0.2, true), p("0.20mm Standard", 0.2)]);
    expect(levels.map((l) => l.process.name)).toEqual(["0.20mm Standard"]);
  });

  it("picks one preset per level, preferring the standard one", () => {
    const levels = qualityLevels([
      p("0.20mm High Quality", 0.2),
      p("0.20mm Standard", 0.2),
      p("0.28mm Standard", 0.28),
      p("0.12mm High Quality", 0.12),
      p("0.08mm Standard", 0.08),
    ]);
    expect(levels.map((l) => [l.level, l.process.name])).toEqual([
      ["draft", "0.28mm Standard"],
      ["standard", "0.20mm Standard"],
      ["detailed", "0.12mm High Quality"],
      ["ultra", "0.08mm Standard"],
    ]);
  });

  it("prefers the recommended preset over the vendor's", () => {
    const levels = qualityLevels([p("0.20mm High Quality", 0.2), p("0.20mm Standard", 0.2), p("0.20mm Recommended", 0.2)]);
    expect(levels.map((l) => l.process.name)).toEqual(["0.20mm Recommended"]);
  });

  it("gives the extreme preset its own level, without taking the standard one", () => {
    const levels = qualityLevels([p("0.20mm Extreme", 0.2), p("Extreme meu", 0.2, true), p("0.20mm Standard", 0.2)]);
    expect(levels.map((l) => [l.level, l.process.name])).toEqual([
      ["extreme", "0.20mm Extreme"],
      ["standard", "0.20mm Standard"],
    ]);
  });

  it("reads the level from the nozzle, with the printer's own preset among them", () => {
    const wide = [0.24, 0.32, 0.4, 0.48, 0.56].map((h) => p(`${h.toFixed(2)}mm Standard @BBL A1 0.8 nozzle`, h));
    expect(qualityLevels(wide, 0.8).map((l) => [l.level, l.process.layerHeight])).toEqual([
      ["draft", 0.56],
      ["fast", 0.48],
      ["standard", 0.4],
      ["fine", 0.32],
      ["detailed", 0.24],
    ]);
    const pair = [p("0.20mm Balanced Strength @BBL H2D", 0.2), p("0.20mm Standard @BBL H2D", 0.2)];
    expect(qualityLevels(pair).map((l) => l.process.name)).toEqual(["0.20mm Standard @BBL H2D"]);
    expect(qualityLevels(pair, 0.4, pair[0]!.name).map((l) => l.process)).toEqual([pair[0]]);
  });

  it("tells presets of the same layer height apart", () => {
    const names = ["0.20mm Standard @BBL A1", "0.20mm Strength @BBL A1", "0.08mm Extra Fine @BBL A1"];
    expect(names.map((n) => presetKind(p(n, 0.2)))).toEqual(["Standard", "Strength", "Extra Fine"]);
  });

  it("recognizes a choice only when all its values match", () => {
    expect(matchChoice({ enable_support: false, support_type: "tree(auto)" }, SUPPORT_CHOICES)).toBe("none");
    expect(matchChoice({ enable_support: true, support_type: "normal(auto)", support_on_build_plate_only: true }, SUPPORT_CHOICES)).toBeNull();
    expect(matchChoice({ enable_support: true, brixell_support_auto: true, support_type: "normal(auto)" }, SUPPORT_CHOICES)).toBe("auto");
    expect(matchChoice({ brim_type: "no_brim" }, ADHESION_CHOICES)).toBe("none");
  });

  it("offers automatic supports first, and each choice reads back as itself", () => {
    expect(SUPPORT_CHOICES[0]!.id).toBe("auto");
    let values = {};
    for (const c of [...SUPPORT_CHOICES, ...SUPPORT_CHOICES].reverse()) {
      values = { ...values, ...c.values };
      expect(matchChoice(values, SUPPORT_CHOICES)).toBe(c.id);
    }
  });

  it("keeps what was chosen for supports before there was automatic", () => {
    expect(keepSupportChoice({ enable_support: true })).toEqual({ enable_support: true, brixell_support_auto: false });
    expect(keepSupportChoice({ wall_loops: 4 })).toEqual({ wall_loops: 4 });
    const auto = { enable_support: true, brixell_support_auto: true };
    expect(keepSupportChoice(auto)).toBe(auto);
  });
});
