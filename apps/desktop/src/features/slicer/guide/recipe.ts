import { qualityLevels } from "../simple";
import type { PrinterSetup, ProcessInfo, SettingValue, StrengthId } from "../types";
import type { PartFacts } from "./facts";

/** The first question: what the part is for. */
export const PURPOSES = ["display", "use", "sell"] as const;
export type Purpose = (typeof PURPOSES)[number];

/** The second: quick or good looking, from one end to the other. */
export const TASTES = ["fast", "balanced", "beautiful", "extreme"] as const;
export type Taste = (typeof TASTES)[number];

export interface Answers {
  purpose: Purpose;
  taste: Taste;
}

/** One choice of Brix and why, in one sentence (`t.guide.reasons`). */
export type Reason =
  | { id: "layer"; mm: number; why: "small" | "sloped" | "straight" | "big" | "fast" | "balanced" | "fine" }
  | { id: "strength"; walls: number; infill: number; purpose: Purpose; light: boolean }
  | { id: "supports"; on: boolean }
  | { id: "brim" }
  | { id: "turned"; count: number; less: number }
  | { id: "ironing"; all: boolean }
  | { id: "seam" }
  | { id: "precise" }
  | { id: "slowWall"; speed: number }
  | { id: "thinWalls"; mm: number };

/** Something the person should know, which no setting solves. */
export type Caution = { id: "heat"; material: string } | { id: "tooThin"; mm: number; nozzle: number };

export interface Recipe {
  taste: Taste;
  process: string;
  values: Record<string, SettingValue>;
  reasons: Reason[];
}

/** Settings Brix decides: whatever they were before, his answer takes their place. */
export const GUIDED_SETTINGS = [
  "layer_height",
  "wall_loops",
  "sparse_infill_density",
  "sparse_infill_pattern",
  "top_shell_layers",
  "bottom_shell_layers",
  "enable_support",
  "support_type",
  "support_on_build_plate_only",
  "brim_type",
  "brim_width",
  "ironing_type",
  "seam_slope_type",
  "precise_outer_wall",
  "outer_wall_speed",
  "wall_generator",
] as const;

/** Layer heights for a 0.4 mm nozzle; other nozzles in proportion. */
const LAYER: Record<Taste, [normal: number, detailed: number]> = {
  fast: [0.24, 0.2],
  balanced: [0.2, 0.16],
  beautiful: [0.16, 0.12],
  extreme: [0.12, 0.08],
};
const BIG_LAYER = 0.28;

const SMALL_MM = 35;
const BIG_MM = 120;
/** Under this share of leaning surface, thinner layers change nothing you can see. */
const STRAIGHT = 0.04;
const SLOPED = 0.18;
/** Less flat top than this is not worth ironing. */
const FLAT_TOP_MM2 = 150;
const TOP_MM = 0.8;
const BOTTOM_MM = 0.6;
const SLOW_WALL = 60;

function layerFor(taste: Taste, facts: PartFacts): { mm: number; why: Extract<Reason, { id: "layer" }>["why"] } {
  const [normal, detailed] = LAYER[taste];
  if (facts.slopedShare < STRAIGHT) {
    if (taste === "fast") return facts.largestMm > BIG_MM ? { mm: BIG_LAYER, why: "big" } : { mm: normal, why: "straight" };
    return { mm: normal, why: "straight" };
  }
  if (facts.largestMm < SMALL_MM) return { mm: detailed, why: "small" };
  if (facts.slopedShare > SLOPED) return { mm: detailed, why: "sloped" };
  if (taste === "fast" && facts.largestMm > BIG_MM) return { mm: BIG_LAYER, why: "big" };
  return { mm: normal, why: taste === "fast" ? "fast" : taste === "balanced" ? "balanced" : "fine" };
}

function strengthFor({ purpose, taste }: Answers): StrengthId {
  if (purpose === "use") return "strong";
  if (purpose === "display" && taste === "fast") return "light";
  return "standard";
}

/** The three answers side by side, quickest first: what was asked for and its neighbours. */
export function tastesAround(taste: Taste): Taste[] {
  const at = Math.min(Math.max(TASTES.indexOf(taste) - 1, 0), TASTES.length - 3);
  return TASTES.slice(at, at + 3);
}

export interface PlateAdvice {
  /** Supports and brim worked out with the parts' position (`planPerfectPlate`). */
  overrides: Record<string, SettingValue>;
  turned: number;
  /** How much of the surface hanging in the air the turn took away, %. */
  overhangLess: number;
}

export function recipeFor(answers: Answers, facts: PartFacts, setup: PrinterSetup, plate: PlateAdvice): Recipe | null {
  const { purpose, taste } = answers;
  const presets = qualityLevels(setup.processes).map((l) => l.process);
  const nozzle = setup.machine.nozzleDiameter || 0.4;
  const layer = layerFor(taste, facts);
  const wanted = layer.mm * (nozzle / 0.4);
  const process = presets.reduce<ProcessInfo | null>(
    (best, p) => (best && Math.abs(best.layerHeight - wanted) <= Math.abs(p.layerHeight - wanted) ? best : p),
    null,
  );
  if (!process) return null;
  const h = process.layerHeight;
  const own = (id: string) => Number(process.values[id] ?? 0);
  const values: Record<string, SettingValue> = { ...plate.overrides };
  const reasons: Reason[] = [{ id: "layer", mm: h, why: layer.why }];

  const strength = strengthFor(answers);
  const inside = setup.strengths.find((s) => s.id === strength)?.values ?? {};
  Object.assign(values, inside);
  const walls = Math.max(Number(inside.wall_loops ?? own("wall_loops")), purpose === "sell" || taste === "extreme" ? 3 : 0);
  values.wall_loops = walls;
  // Thin layers need more of them for the same closed top and bottom.
  values.top_shell_layers = Math.max(own("top_shell_layers"), Number(inside.top_shell_layers ?? 0), Math.ceil(TOP_MM / h - 1e-6));
  values.bottom_shell_layers = Math.max(own("bottom_shell_layers"), Number(inside.bottom_shell_layers ?? 0), Math.ceil(BOTTOM_MM / h - 1e-6));
  reasons.push({
    id: "strength",
    walls,
    infill: Number(values.sparse_infill_density ?? own("sparse_infill_density")),
    purpose,
    light: strength === "light",
  });

  if (plate.turned > 0) reasons.push({ id: "turned", count: plate.turned, less: plate.overhangLess });
  reasons.push({ id: "supports", on: values.enable_support === true });
  if (values.brim_type === "outer_only") reasons.push({ id: "brim" });

  const pretty = taste === "beautiful" || taste === "extreme";
  const ironing = pretty && purpose !== "use" && facts.flatTopMm2 >= FLAT_TOP_MM2;
  values.ironing_type = ironing ? (taste === "extreme" ? "top" : "topmost") : "no ironing";
  if (ironing) reasons.push({ id: "ironing", all: taste === "extreme" });

  const ramp = taste === "extreme" && facts.roundWalls;
  values.seam_slope_type = ramp ? "external" : "none";
  if (ramp) reasons.push({ id: "seam" });

  const precise = purpose === "use" || taste === "extreme";
  values.precise_outer_wall = precise;
  if (precise) reasons.push({ id: "precise" });

  if (taste === "extreme") {
    const speed = Math.min(own("outer_wall_speed") || SLOW_WALL, SLOW_WALL);
    values.outer_wall_speed = speed;
    reasons.push({ id: "slowWall", speed });
  }

  if (facts.thinWallMm !== null) {
    values.wall_generator = "arachne";
    reasons.push({ id: "thinWalls", mm: facts.thinWallMm });
  }

  // Only settings this printer has, and only what differs from its preset.
  const known = new Set(setup.settings.map((s) => s.id));
  const changed = Object.entries(values).filter(([id, v]) => known.has(id) && process.values[id] !== v);
  const applied = (id: string) => known.has(id);
  return {
    taste,
    process: process.name,
    values: Object.fromEntries(changed),
    reasons: reasons.filter((r) => {
      if (r.id === "ironing") return applied("ironing_type");
      if (r.id === "seam") return applied("seam_slope_type");
      if (r.id === "precise") return applied("precise_outer_wall");
      if (r.id === "slowWall") return applied("outer_wall_speed");
      if (r.id === "thinWalls") return applied("wall_generator");
      return true;
    }),
  };
}

/** Up to three recipes, quickest first; ones that would print the same are shown once. */
export function recipesFor(answers: Answers, facts: PartFacts, setup: PrinterSetup, plate: PlateAdvice): Recipe[] {
  const out: Recipe[] = [];
  const seen = new Map<string, number>();
  for (const taste of tastesAround(answers.taste)) {
    const recipe = recipeFor({ ...answers, taste }, facts, setup, plate);
    if (!recipe) continue;
    const key = JSON.stringify([recipe.process, Object.entries(recipe.values).sort(([a], [b]) => a.localeCompare(b))]);
    const same = seen.get(key);
    if (same === undefined) {
      seen.set(key, out.length);
      out.push(recipe);
    } else if (taste === answers.taste) out[same] = recipe;
  }
  return out;
}

/** Glass transition around 60 °C: a PLA part left in a parked car bends. */
const SOFTENS_EARLY = /\bPLA\b/i;

export function cautionsFor(answers: Answers, facts: PartFacts, setup: PrinterSetup, materials: readonly string[]): Caution[] {
  const out: Caution[] = [];
  const nozzle = setup.machine.nozzleDiameter || 0.4;
  if (facts.thinWallMm !== null && facts.thinWallMm < nozzle * 0.75) out.push({ id: "tooThin", mm: facts.thinWallMm, nozzle });
  const soft = answers.purpose === "use" ? materials.find((m) => SOFTENS_EARLY.test(m)) : undefined;
  if (soft) out.push({ id: "heat", material: soft });
  return out;
}
