import { describe, expect, it } from "vitest";
import { ADHESION_CHOICES, matchChoice, qualityLevels, SUPPORT_CHOICES } from "./simple";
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

  it("recognizes a choice only when all its values match", () => {
    expect(matchChoice({ enable_support: false, support_type: "tree(auto)" }, SUPPORT_CHOICES)).toBe("none");
    expect(matchChoice({ enable_support: true, support_type: "normal(auto)", support_on_build_plate_only: true }, SUPPORT_CHOICES)).toBeNull();
    expect(matchChoice({ brim_type: "no_brim" }, ADHESION_CHOICES)).toBe("none");
  });
});
