import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { because, guideLabels, t } from "@/i18n";
import type { FilamentInfo, PrinterSetup, SettingDef, SettingValue } from "../types";
import { testSetup } from "../ui/fixtures";
import type { PartFacts } from "./facts";
import { recipeFor, type Answers, type PlateAdvice } from "./recipe";
import { GUIDED_SETTINGS, MATERIAL_RULES, PERSONS, RULES, shrinks, soft, sticky } from "./rules";
import { decisionLabel } from "./texts";

const core = (file: string) => readFileSync(resolve(__dirname, "../../../../../../crates/core/src", file), "utf8");
const idsIn = (source: string, from: string) => {
  const start = source.indexOf(from);
  const table = source.slice(start, source.indexOf("\n];", start));
  return [...new Set([...table.matchAll(/(?:num|pct|int|toggle|choice|field|printers)\(\s*"(\w+)"|\bid: "(\w+)"/g)].map((m) => m[1] ?? m[2]!))].sort();
};
const SETTINGS = idsIn(core("settings.rs"), "pub static SETTINGS");

/** Values of `0.20mm Recommended` for the Kobra 4, or close. */
const PROFILE: Record<string, SettingValue> = {
  wall_loops: 2,
  sparse_infill_density: 15,
  sparse_infill_pattern: "cubic",
  top_shell_layers: 5,
  bottom_shell_layers: 4,
  enable_support: false,
  support_type: "tree(auto)",
  support_style: "default",
  support_top_z_distance: 0.2,
  support_interface_top_layers: 2,
  support_interface_spacing: 0.5,
  tree_support_branch_diameter: 2,
  tree_support_wall_count: 0,
  bridge_no_support: false,
  brim_type: "auto_brim",
  brim_width: 5,
  ironing_type: "no ironing",
  seam_slope_type: "none",
  seam_position: "aligned",
  wall_generator: "classic",
  outer_wall_speed: 120,
  inner_wall_speed: 300,
  travel_speed: 300,
  initial_layer_speed: 50,
  default_acceleration: 6000,
  outer_wall_acceleration: 2000,
  internal_solid_infill_acceleration: 0,
  infill_combination: false,
  infill_combination_max_layer_height: 100,
  hole_to_polyhole: false,
  fuzzy_skin: "none",
  xy_hole_compensation: 0,
};
const room = (value: number, min: number, max: number) => ({ value, min, max });
const filament = (material: string): FilamentInfo => ({
  ...testSetup.filaments[0]!,
  name: material,
  material,
  tunables: { nozzle_temperature: room(220, 210, 230), fan_max_speed: room(80, 0, 100), filament_flow_ratio: room(0.98, 0.98, 0.98), filament_z_hop: room(0.4, 0, 0.6) },
});
const pla = filament("PLA");
const setup: PrinterSetup = {
  ...testSetup,
  machine: { ...testSetup.machine, nozzleDiameter: 0.4, maxSpeed: 600, maxAcceleration: 20000 },
  processes: [0.08, 0.12, 0.16, 0.2, 0.24, 0.28].map((h) => ({ name: `${h}`, layerHeight: h, user: false, values: { layer_height: h, ...PROFILE } })),
  defaultProcess: "0.2",
  settings: SETTINGS.map((id) => ({ id, group: "quality" }) as SettingDef),
  strengths: [
    { id: "light", values: { sparse_infill_density: 10, sparse_infill_pattern: "lightning" } },
    { id: "standard", values: { sparse_infill_density: 15, sparse_infill_pattern: "cubic" } },
    { id: "strong", values: { wall_loops: 4, sparse_infill_density: 30, sparse_infill_pattern: "cubic" } },
  ],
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
const pick = (answers: Answers, facts: Partial<PartFacts> = {}, plate: Partial<PlateAdvice> = {}) =>
  recipeFor(answers, { ...part, ...facts }, setup, { overrides: {}, turned: 0, overhangLess: 0, filaments: [pla], ...plate })!;
const DISPLAY = { purpose: "display", taste: "balanced" } as const;
const USE = { purpose: "use", taste: "balanced" } as const;
const PRETTY = { purpose: "display", taste: "extreme" } as const;
const hanging = { overrides: { enable_support: true, support_type: "tree(auto)" } };

describe("a rule for everything", () => {
  it("covers every setting of the slicer, and nothing that no longer exists", () => {
    expect(SETTINGS.length).toBeGreaterThan(250);
    expect(Object.keys(RULES).sort()).toEqual(SETTINGS);
  });

  it("covers every filament value the slicer lets a print change", () => {
    expect(Object.keys(MATERIAL_RULES).sort()).toEqual(idsIn(core("tuning.rs"), "const FIELDS"));
  });

  it("gives each one a name and a reason to read", () => {
    for (const id of [...SETTINGS, ...Object.keys(MATERIAL_RULES), ...Object.keys(guideLabels)]) expect(decisionLabel(id), id).not.toBe(id);
    for (const text of Object.values(because)) expect(text).toMatch(/\.$/);
    for (const d of pick(USE).decisions) expect(Object.keys(t.guide.all.areas)).toContain(d.area);
  });

  it("lists every setting the printer has a value for, whatever was asked", () => {
    for (const purpose of ["display", "use", "sell"] as const)
      for (const taste of ["fast", "balanced", "beautiful", "extreme"] as const) {
        const { decisions, values, process } = pick({ purpose, taste }, { slender: true, lowAdhesion: true, thinWallMm: 0.5 }, hanging);
        const ids = new Set(decisions.map((d) => d.id));
        for (const id of Object.keys(PROFILE)) expect(ids).toContain(id);
        // What is told as changed is what changes, and the other way round.
        const own = setup.processes.find((p) => p.name === process)!.values;
        const told = decisions.filter((d) => d.usual !== undefined && !(d.id in MATERIAL_RULES)).map((d) => d.id);
        expect(told.sort()).toEqual(Object.keys(values).filter((id) => own[id] !== undefined).sort());
      }
  });
});

describe("rules that look at the part, the goal and the material", () => {
  it("prints fine infill in thicker lines, up to three quarters of the nozzle", () => {
    expect(pick({ purpose: "sell", taste: "extreme" }).values).toMatchObject({ infill_combination: true, infill_combination_max_layer_height: 75 });
    expect(pick(USE).values).not.toHaveProperty("infill_combination");
  });

  it("holds a wide flat underside straight and leaves the rest to branches", () => {
    expect(pick(DISPLAY, { flatUnderMm2: 1500 }, hanging).values.support_style).toBe("tree_hybrid");
    expect(pick(DISPLAY, { flatUnderMm2: 100 }, hanging).values).not.toHaveProperty("support_style");
    expect(pick(DISPLAY, { flatUnderMm2: 1500 }).values).not.toHaveProperty("support_style");
  });

  it("leaves more room under supports of a material that sticks, unless an earlier print said how much", () => {
    const petg = { ...hanging, filaments: [filament("PETG")] };
    expect(pick(DISPLAY, {}, petg).values.support_top_z_distance).toBe(0.25);
    const learned = recipeFor(DISPLAY, part, setup, { turned: 0, overhangLess: 0, ...petg }, { gap: 1 })!;
    expect(learned.values.support_top_z_distance).toBe(0.25);
    expect(learned.decisions.find((d) => d.id === "support_top_z_distance")!.why).toBe("learned");
  });

  it("moves gently with a tall thin part, and never speeds a setting up to do it", () => {
    const { values, tuning } = pick({ purpose: "display", taste: "fast" }, { slender: true });
    expect(values).toMatchObject({ travel_speed: 200, default_acceleration: 3000, initial_layer_speed: 35 });
    expect(values).not.toHaveProperty("internal_solid_infill_acceleration");
    expect(tuning.PLA).toMatchObject({ filament_z_hop: 0.6 });
  });

  it("travels faster only when time matters and the printer is made for it", () => {
    expect(pick({ purpose: "display", taste: "fast" }).values.travel_speed).toBe(480);
    expect(pick(DISPLAY).values).not.toHaveProperty("travel_speed");
  });

  it("warms the nozzle for strength and cools it for detail, inside what the filament takes", () => {
    expect(pick(USE).tuning).toEqual({ PLA: { nozzle_temperature: 225 } });
    expect(pick(PRETTY).tuning.PLA!.nozzle_temperature).toBe(215);
    // From one piece to the next, hotter plastic would leave strings.
    expect(pick(USE, { apart: 0.8 }).tuning).toEqual({});
    const atTop = { ...pla, tunables: { nozzle_temperature: room(250, 240, 250) } };
    const { tuning, decisions } = pick(USE, {}, { filaments: [atTop] });
    expect(tuning).toEqual({});
    expect(decisions.find((d) => d.id === "nozzle_temperature")).toMatchObject({ value: 250, why: "material" });
  });

  it("blows less only on materials whose layers part", () => {
    expect(pick(USE, {}, { filaments: [filament("PETG")] }).tuning.PETG).toMatchObject({ fan_max_speed: 60 });
    expect(pick(USE).tuning.PLA).not.toHaveProperty("fan_max_speed");
  });

  it("gives a large part of a material that shrinks a brim, and a soft one an infill that bends", () => {
    expect(pick(DISPLAY, {}, { filaments: [filament("ABS")] }).values).toMatchObject({ brim_type: "outer_only", brim_width: 8 });
    expect(pick(DISPLAY).values).not.toHaveProperty("brim_type");
    expect(pick(DISPLAY, {}, { filaments: [filament("TPU")] }).values.sparse_infill_pattern).toBe("gyroid");
  });

  it("knows the families by the names makers use", () => {
    const is = (test: typeof shrinks, ...names: string[]) => names.map((n) => test({ filaments: [filament(n)] }));
    expect(is(shrinks, "ABS", "ASA-CF", "PA6-CF", "PAHT-CF", "PC", "PP-GF", "PE-CF")).not.toContain(false);
    expect(is(shrinks, "PLA", "PLA-CF", "PETG", "PCTG", "PEBA", "PET-CF", "TPU", "PVA")).not.toContain(true);
    expect(is(sticky, "PETG-CF", "TPU-AMS", "PCTG")).not.toContain(false);
    expect(is(soft, "PETG", "PLA")).not.toContain(true);
  });

  it("keeps what the person chose for the look, the colours and their own measurements", () => {
    const { values, decisions } = pick(DISPLAY, {}, { current: { fuzzy_skin: "external", xy_hole_compensation: 0.1, wall_loops: 9 } });
    expect(values).not.toHaveProperty("fuzzy_skin");
    expect(decisions.find((d) => d.id === "fuzzy_skin")).toMatchObject({ value: "external", why: "yours" });
    expect(decisions.find((d) => d.id === "xy_hole_compensation")!.value).toBe(0.1);
    expect(decisions.find((d) => d.id === "wall_loops")!.value).toBe(2);
    for (const id of PERSONS) expect(GUIDED_SETTINGS).not.toContain(id);
  });
});
