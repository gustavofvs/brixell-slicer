import { describe, expect, it } from "vitest";
import type { FilamentInfo, PrinterSetup, SettingValue } from "../types";
import type { PartFacts } from "./facts";
import { isFilled, SOFT } from "./materials";
import { PURPOSES, recipeFor, TASTES, type Answers, type Recipe } from "./recipe";
import { rooms, shippedPrinters } from "./shippedFixtures";
import { WISHES, type Wish } from "./wishes";

const ROOMS = rooms();
const PRINTERS = shippedPrinters();

const plain: PartFacts = {
  largestMm: 80,
  heightMm: 60,
  slopedShare: 0.1,
  flatTopMm2: 900,
  flatUnderMm2: 0,
  slender: false,
  roundWalls: false,
  needsSupports: false,
  lowAdhesion: false,
  thinWallMm: null,
  holeMm: 4,
  vessel: false,
  footMm2: 900,
  pointed: false,
  bulkMm2: 1200,
  solid: 1,
  apart: 0,
};
/** Parts that pull the decisions in different ways. */
const PARTS: Partial<PartFacts>[] = [
  {},
  { largestMm: 22, heightMm: 20, slopedShare: 0.4, pointed: true, footMm2: 40, bulkMm2: 200 },
  { largestMm: 190, heightMm: 40, slopedShare: 0, bulkMm2: 9000, flatTopMm2: 12000, needsSupports: true, flatUnderMm2: 900 },
  { slender: true, heightMm: 150, roundWalls: true, vessel: true, thinWallMm: 0.5, lowAdhesion: true },
];
const WISH_SETS: Wish[][] = [[], ...WISHES.map((w) => [w]), ["strong", "fits", "heat", "water", "release", "quiet"], ["light", "fits", "quiet"]];
const ANSWERS: Answers[] = PURPOSES.flatMap((purpose) => TASTES.flatMap((taste) => WISH_SETS.map((wishes) => ({ purpose, taste, wishes }))));
/** What the person may have set by hand and a recipe keeps. */
const HANDS: Record<string, SettingValue>[] = [{}, { spiral_mode: true }, { fuzzy_skin: "external" }];

const one = (setup: PrinterSetup, answers: Answers, filament: FilamentInfo, facts: Partial<PartFacts> = {}, current = {}) =>
  recipeFor(answers, { ...plain, ...facts }, setup, {
    overrides: facts.needsSupports ? { enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: false, brim_type: "auto_brim" } : { enable_support: false, brim_type: "auto_brim" },
    turned: 0,
    overhangLess: 0,
    filaments: [filament],
    current,
  });

/** What is wrong with a recipe, in words; empty when a specialist would sign it. */
function faults(setup: PrinterSetup, filament: FilamentInfo, recipe: Recipe | null, current: Record<string, SettingValue>): string[] {
  if (!recipe) return ["no recipe"];
  const process = setup.processes.find((p) => p.name === recipe.process)!;
  const now = (id: string) => recipe.values[id] ?? current[id] ?? process.values[id];
  const num = (id: string) => (typeof now(id) === "number" ? (now(id) as number) : undefined);
  const nozzle = setup.machine.nozzleDiameter;
  const out: string[] = [];
  const wrong = (test: boolean, what: string) => test && out.push(what);

  for (const { id, kind, min, max, options } of ROOMS) {
    const v = recipe.values[id];
    if (v === undefined) continue;
    if (options) wrong(!options.includes(String(v)), `${id} has no option ${v}`);
    else if (kind === "toggle") wrong(typeof v !== "boolean", `${id} is ${v}`);
    else wrong(typeof v !== "number" || !Number.isFinite(v) || v < min! || v > max!, `${id} = ${v}, outside ${min}–${max}`);
  }
  // Only the presets of the printer decide the height, and none too thick for the nozzle is taken when there is another.
  if (setup.processes.some((p) => p.layerHeight <= nozzle * 0.8)) wrong(process.layerHeight > nozzle * 0.8 + 1e-6, `layers of ${process.layerHeight} from a ${nozzle} nozzle`);
  for (const id of ["outer_wall_speed", "inner_wall_speed", "sparse_infill_speed", "top_surface_speed", "initial_layer_speed", "default_acceleration", "outer_wall_acceleration"]) {
    const [v, own] = [num(id), process.values[id]];
    if (v !== undefined && typeof own === "number" && own > 0) wrong(v > own || v <= 0, `${id} goes from ${own} to ${v}`);
  }
  const travel = num("travel_speed");
  if (travel && setup.machine.maxSpeed && travel > Number(process.values.travel_speed)) wrong(travel > setup.machine.maxSpeed, `travels at ${travel} of ${setup.machine.maxSpeed}`);

  const melt = filament.tunables?.filament_max_volumetric_speed?.value;
  const outer = num("outer_wall_speed");
  if (melt && outer && outer > 10) wrong(outer * (num("outer_wall_line_width") || nozzle * 1.05) * process.layerHeight > melt, `outer wall asks more than ${melt} mm³/s`);
  const ironed = now("ironing_type") !== undefined && now("ironing_type") !== "no ironing";
  wrong(ironed && (SOFT.test(filament.material) || isFilled(filament)), `irons ${filament.name}`);
  const scarf = now("seam_slope_type") !== undefined && now("seam_slope_type") !== "none";
  wrong(scarf && (outer ?? 0) > 100, "ramp seam in a hurry");
  if (current.spiral_mode) {
    wrong(num("wall_loops") !== 1 || num("sparse_infill_density") !== 0 || num("top_shell_layers") !== 0, "vase with something inside");
    wrong(now("enable_support") === true || ironed || scarf, "vase with extras");
  } else {
    wrong((num("wall_loops") ?? 0) < 2, "one wall");
    wrong((num("top_shell_layers") ?? 0) * process.layerHeight < 0.79, "thin top");
  }
  if (current.fuzzy_skin) wrong(scarf || now("precise_outer_wall") === true, "rough and exact at once");
  if (Number(now("max_volumetric_extrusion_rate_slope")) > 0) wrong(now("enable_arc_fitting") === true, "arcs with a smoothed flow");
  if (now("enable_support") === true && !filament.forSupports && num("support_top_z_distance") !== undefined) wrong(num("support_top_z_distance")! < 0.1, "welded supports");
  for (const [name, values] of Object.entries(recipe.tuning))
    for (const [id, v] of Object.entries(values)) {
      const room = filament.tunables?.[id];
      wrong(!room || v < room.min || v > room.max, `${name}: ${id} = ${v}`);
    }
  return out;
}

const describeAnswers = (a: Answers) => [a.purpose, a.taste, ...(a.wishes ?? [])].join("+");

describe("every printer the app ships", () => {
  it("is here, with its own presets", () => {
    expect(PRINTERS.length).toBeGreaterThan(100);
    expect(ROOMS.length).toBeGreaterThan(250);
    for (const p of PRINTERS) {
      expect(p.processes.length, p.machine.name).toBeGreaterThan(0);
      expect(p.filaments.length, p.machine.name).toBeGreaterThan(0);
    }
  });

  it("gets a recipe with nothing that fights, for every material it has", () => {
    const found = new Map<string, string>();
    let turn = 0;
    for (const setup of PRINTERS) {
      const materials = new Map(setup.filaments.map((f) => [f.material, f]));
      for (const filament of materials.values())
        // A few of the answers each, going round them all many times over.
        for (let i = 0; i < 6; i++, turn += 7) {
          const answers = ANSWERS[turn % ANSWERS.length]!;
          const facts = PARTS[turn % PARTS.length]!;
          const current = HANDS[(turn >> 3) % HANDS.length]!;
          for (const fault of faults(setup, filament, one(setup, answers, filament, facts, current), current))
            if (!found.has(fault)) found.set(fault, `${setup.machine.name}, ${filament.name}, ${describeAnswers(answers)}`);
        }
    }
    expect(Object.fromEntries(found)).toEqual({});
  }, 120_000);

  it("gets one for every answer there is, on a slow, a usual and a quick one", () => {
    const found = new Map<string, string>();
    for (const name of ["Anycubic Chiron 0.4 nozzle", "Anycubic Kobra 4 0.4 nozzle", "Bambu Lab X1 Carbon 0.4 nozzle"]) {
      const setup = PRINTERS.find((p) => p.machine.name === name)!;
      const materials = new Map(setup.filaments.map((f) => [f.material, f]));
      const some = [...materials].filter(([m]) => /^(PLA|PETG|ABS|TPU|PLA-CF)$/.test(m)).map(([, f]) => f);
      for (const filament of some)
        for (const answers of ANSWERS)
          for (const facts of PARTS)
            for (const fault of faults(setup, filament, one(setup, answers, filament, facts), {}))
              if (!found.has(fault)) found.set(fault, `${name}, ${filament.name}, ${describeAnswers(answers)}`);
    }
    expect(Object.fromEntries(found)).toEqual({});
  }, 120_000);

  it("does what was asked for on all of them", () => {
    const wrong: string[] = [];
    for (const setup of PRINTERS) {
      const pla = setup.filaments.find((f) => f.material === "PLA") ?? setup.filaments[0]!;
      const value = (wishes: Wish[], id: string) => {
        const r = one(setup, { purpose: "sell", taste: "balanced", wishes }, pla)!;
        return Number(r.values[id] ?? setup.processes.find((p) => p.name === r.process)!.values[id] ?? NaN);
      };
      const { name } = setup.machine;
      if (!(value(["strong"], "wall_loops") > value([], "wall_loops"))) wrong.push(`${name}: strong has no more walls`);
      if (!(value(["light"], "wall_loops") < value([], "wall_loops"))) wrong.push(`${name}: light has no fewer walls`);
      if (!(value(["quiet"], "outer_wall_speed") <= value([], "outer_wall_speed"))) wrong.push(`${name}: quiet is quicker`);
      const pretty = one(setup, { purpose: "display", taste: "extreme" }, pla)!;
      const own = setup.processes.find((p) => p.name === pretty.process)!.values.outer_wall_speed;
      if (typeof own === "number" && own > 30 && !(Number(pretty.values.outer_wall_speed) < own)) wrong.push(`${name}: no slower for looks (${own})`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});
