import { describe, expect, it } from "vitest";
import { testSetup } from "../ui/fixtures";
import type { PrinterSetup, SettingDef } from "../types";
import type { PartFacts } from "./facts";
import { cautionsFor, GUIDED_SETTINGS, recipeFor, recipesFor, tastesAround, type Answers } from "./recipe";

const setup: PrinterSetup = {
  ...testSetup,
  processes: [0.08, 0.12, 0.16, 0.2, 0.24, 0.28].map((h) => ({
    name: `${h}`,
    layerHeight: h,
    user: false,
    values: { wall_loops: 2, sparse_infill_density: 15, top_shell_layers: 4, bottom_shell_layers: 3, outer_wall_speed: 200, ironing_type: "no ironing" },
  })),
  defaultProcess: "0.2",
  settings: GUIDED_SETTINGS.map((id) => ({ id }) as SettingDef),
};
const part: PartFacts = {
  largestMm: 80,
  heightMm: 60,
  slopedShare: 0.1,
  flatTopMm2: 0,
  flatUnderMm2: 0,
  slender: false,
  roundWalls: false,
  needsSupports: false,
  lowAdhesion: false,
  thinWallMm: null,
  holeMm: null,
  vessel: false,
  footMm2: 900,
  pointed: false,
  bulkMm2: 1200,
  solid: 1,
  apart: 0,
};
const plate = { overrides: {}, turned: 0, overhangLess: 0 };
const pick = (answers: Answers, facts: Partial<PartFacts> = {}) => recipeFor(answers, { ...part, ...facts }, setup, plate)!;

describe("the settings Brix chooses", () => {
  it("prettier always means thinner layers, whatever the part", () => {
    for (const facts of [{}, { slopedShare: 0 }, { slopedShare: 0.5 }, { largestMm: 20 }, { largestMm: 180 }]) {
      const heights = (["fast", "balanced", "beautiful", "extreme"] as const).map((taste) => Number(pick({ purpose: "display", taste }, facts).process));
      expect(heights).toEqual([...heights].sort((a, b) => b - a));
      expect(new Set(heights).size).toBe(4);
    }
  });

  it("looks at the part: curves get thinner layers, straight walls do not", () => {
    const answers = { purpose: "display", taste: "balanced" } as const;
    expect(pick(answers, { slopedShare: 0.4 }).process).toBe("0.16");
    expect(pick(answers, { slopedShare: 0 }).process).toBe("0.2");
  });

  it("extreme quality slows the outer wall, irons the tops and hides the seam of a round part", () => {
    const { values, reasons } = pick({ purpose: "display", taste: "extreme" }, { flatTopMm2: 900, roundWalls: true });
    expect(values).toMatchObject({ outer_wall_speed: 60, ironing_type: "top", seam_slope_type: "external", precise_outer_wall: true, wall_loops: 3 });
    expect(reasons.map((r) => r.id)).toEqual(expect.arrayContaining(["slowWall", "ironing", "seam", "precise"]));
  });

  it("a part that works gets more walls and infill, and no ironing", () => {
    const { values } = pick({ purpose: "use", taste: "beautiful" }, { flatTopMm2: 900 });
    expect(values).toMatchObject({ wall_loops: 4, sparse_infill_density: 30 });
    expect(values).not.toHaveProperty("ironing_type");
  });

  it("does not take the quick Extreme preset for one of the same layer height", () => {
    const quick = { ...setup.processes[3]!, name: "0.20mm Extreme", layerHeight: 0.2 };
    const both = { ...setup, processes: [quick, ...setup.processes] };
    expect(recipeFor({ purpose: "use", taste: "balanced" }, part, both, plate)!.process).toBe("0.2");
  });

  it("thin layers keep the top as thick", () => {
    expect(pick({ purpose: "sell", taste: "extreme" }).values.top_shell_layers).toBe(7);
  });

  it("does not touch or explain a setting this printer lacks", () => {
    const poor = { ...setup, settings: [{ id: "wall_loops" } as SettingDef] };
    const recipe = recipeFor({ purpose: "display", taste: "extreme" }, { ...part, flatTopMm2: 900 }, poor, plate)!;
    expect(Object.keys(recipe.values)).toEqual(["wall_loops"]);
    expect(recipe.reasons.map((r) => r.id)).not.toContain("slowWall");
  });

  it("shows what was asked for with its neighbours, quickest first", () => {
    expect(tastesAround("fast")).toEqual(["fast", "balanced", "beautiful"]);
    expect(tastesAround("extreme")).toEqual(["balanced", "beautiful", "extreme"]);
    expect(recipesFor({ purpose: "use", taste: "beautiful" }, part, setup, plate).map((r) => r.taste)).toEqual(["balanced", "beautiful", "extreme"]);
  });

  it("shows options that would print the same only once, keeping the one asked for", () => {
    const single = { ...setup, processes: setup.processes.filter((p) => p.name === "0.2") };
    const tastes = recipesFor({ purpose: "display", taste: "balanced" }, part, single, plate).map((r) => r.taste);
    expect(tastes).toContain("balanced");
    expect(new Set(tastes).size).toBe(tastes.length);
  });

  it("warns about heat only when the part will meet it, offering a spool that takes it, and about walls the nozzle cannot draw", () => {
    const pla = { ...setup.filaments[0]!, name: "PLA", material: "PLA" };
    const petg = { ...pla, name: "PETG", material: "PETG" };
    const hot = { purpose: "use", taste: "fast", wishes: ["heat"] } as const;
    expect(cautionsFor(hot, part, setup, { filaments: [pla] })).toEqual([{ id: "heat", material: "PLA", celsius: 55 }]);
    expect(cautionsFor(hot, part, setup, { filaments: [pla], slots: [{ slot: 1, filament: pla }, { slot: 3, filament: petg }] })).toEqual([
      { id: "heat", material: "PLA", celsius: 55, better: { slot: 3, material: "PETG" } },
    ]);
    expect(cautionsFor(hot, part, setup, { filaments: [petg] })).toEqual([]);
    expect(cautionsFor({ purpose: "use", taste: "fast" }, part, setup, { filaments: [pla] })).toEqual([]);
    expect(cautionsFor({ purpose: "display", taste: "fast" }, { ...part, thinWallMm: 0.2 }, setup, { filaments: [] })).toEqual([{ id: "tooThin", mm: 0.2, nozzle: 0.4 }]);
  });

  it("makes no supports when the person prints without them, even after prints that hung", () => {
    const hangs = { overrides: { enable_support: true, support_type: "tree(auto)" }, turned: 0, overhangLess: 0 };
    const at = (supportless: boolean) => recipeFor({ purpose: "display", taste: "balanced" }, part, setup, { ...hangs, supportless }, { gap: -1 })!;
    expect(at(false).values.enable_support).toBe(true);
    expect(at(true).values.enable_support).not.toBe(true);
    expect(at(true).learned.gap).toBeUndefined();
    expect(at(true).reasons).toContainEqual({ id: "supportless" });
  });
});
