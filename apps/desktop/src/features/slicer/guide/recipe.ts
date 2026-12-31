import type { Axis, Levels } from "../../learn/adjust";
import type { Why } from "@/i18n";
import { isExtreme, qualityLevels } from "../simple";
import type { FilamentInfo, PrinterSetup, ProcessInfo, SettingValue, StrengthId } from "../types";
import { decide, type Decision, type Tuning } from "./decide";
import type { PartFacts } from "./facts";
import { drinksWater, givesWayAt, isFilled, jamsChanger, SHRINKS, standsSun, unmixable, wearsNozzle } from "./materials";
import { soft } from "./rules";
import { wants, type Wish } from "./wishes";

export { GUIDED_SETTINGS } from "./rules";

/** The first question: what the part is for. */
export const PURPOSES = ["display", "use", "sell"] as const;
export type Purpose = (typeof PURPOSES)[number];

/** The second: quick or good looking, from one end to the other. */
export const TASTES = ["fast", "balanced", "beautiful", "extreme"] as const;
export type Taste = (typeof TASTES)[number];

export interface Answers {
  purpose: Purpose;
  taste: Taste;
  /** What else matters, when the person said so. */
  wishes?: readonly Wish[];
}

/** One choice of Brix and why, in one sentence (`t.guide.reasons`). */
export type Reason =
  | { id: "layer"; mm: number; why: "small" | "sloped" | "straight" | "big" | "fast" | "balanced" | "fine" | "thick" }
  | { id: "strength"; walls: number; infill: number; purpose: Purpose; light: boolean }
  | { id: "vase" }
  | { id: "wish"; wish: Exclude<Wish, "heat"> }
  | { id: "standsHeat"; material: string }
  /** The slice showed something starting in the air. */
  | { id: "propped" }
  | { id: "supports"; on: boolean }
  | { id: "supportless" }
  | { id: "brim" }
  | { id: "turned"; count: number; less: number }
  | { id: "ironing"; all: boolean }
  | { id: "seam" }
  | { id: "precise" }
  | { id: "slowWall"; speed: number }
  | { id: "thinWalls"; mm: number }
  /** One of the rules changed something worth telling at once. */
  | { id: "because"; why: Why }
  | Learned;

/** A choice changed by how earlier prints came out; it takes the place of the usual reason. */
export type Learned =
  | { id: "learned"; axis: "grip"; mm: number; slow: boolean }
  | { id: "learned"; axis: "layer"; mm: number }
  | { id: "learned"; axis: "wall"; speed: number }
  | { id: "learned"; axis: "gap"; mm: number; closer: boolean }
  | { id: "learned"; axis: "top"; layers: number }
  | { id: "learned"; axis: "strength"; walls: number; infill: number };

/** Something the person should know, which no setting solves. */
export type Caution =
  | { id: "tooThin"; mm: number; nozzle: number }
  | { id: "unmixable"; one: string; other: string }
  | { id: "clogs"; material: string; nozzle: number }
  /** `sure` when the printer says what its nozzle is made of. */
  | { id: "wears"; material: string; sure: boolean }
  /** `slot` holds a filament that takes the heat, when one is loaded. */
  | { id: "heat"; material: string; celsius: number; better?: { slot: number; material: string } }
  | { id: "open"; material: string }
  | { id: "byHand"; material: string; changer: string }
  | { id: "dry"; material: string };

export interface Recipe {
  taste: Taste;
  process: string;
  values: Record<string, SettingValue>;
  /** What changes in each filament, for this print only. */
  tuning: Tuning;
  /** The choices worth telling at once. */
  reasons: Reason[];
  /** Every setting, with its reason. */
  decisions: Decision[];
  /** What earlier prints changed in it, and by how many steps. */
  learned: Levels;
}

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
const QUICK_TOP_MM = 1;
const BOTTOM_MM = 0.6;
const SLOW_WALL = 60;
const CALM_WALL = 100;
/** Slower than this gains nothing and leaves blobs. */
const SLOWEST_WALL = 30;
const SLOWEST_START = 20;
const MOST_INFILL = 60;
/** Thickness of wall that takes most of what more of it can give (docs/printers.md). */
const STRONG_WALL_MM = 2;
/** Water finds its way through less than this. */
const TIGHT_WALL_MM = 1.6;
const TIGHT_SHELL_MM = 1.2;
const MOST_WALLS = 8;
/** Longer than this, ironing is only for someone who does not look at the clock. */
const LONG_IRONING_S = 45 * 60;
/** Grains need room to pass, at 0.4 mm of nozzle. */
const FILLED_LAYER = 0.15;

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

function strengthFor(answers: Answers): StrengthId {
  const { purpose, taste } = answers;
  if (wants(answers, "strong")) return "strong";
  if (wants(answers, "light")) return purpose === "use" ? "standard" : "light";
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
  /** The person chose to print without supports: the engine makes none, whatever the other settings say. */
  supportless?: boolean;
  /** Settings as they are now, for the ones that stay the person's. */
  current?: Record<string, SettingValue>;
  filaments?: readonly FilamentInfo[];
  /** Spools in use. */
  spools?: number;
  /** Prints with this preset, whatever layers the taste would ask for. */
  process?: string;
}

export function recipeFor(answers: Answers, facts: PartFacts, setup: PrinterSetup, plate: PlateAdvice, levels: Levels = {}): Recipe | null {
  const { purpose, taste } = answers;
  // The Extreme preset is about time and has a light inside; here the answers decide that.
  const all = qualityLevels(
    setup.processes.filter((p) => !isExtreme(p)),
    setup.machine.nozzleDiameter,
    setup.defaultProcess,
  ).map((l) => l.process);
  const { filaments = [], current = {} } = plate;
  const nozzle = setup.machine.nozzleDiameter || 0.4;
  const filled = filaments.some(isFilled);
  const prints = all.filter(({ layerHeight: x }) => x <= nozzle * 0.8 + 1e-6 && (!filled || x >= FILLED_LAYER * (nozzle / 0.4) - 1e-6));
  const presets = prints.length > 0 ? prints : all;
  // Only settings this printer has.
  const known = new Set(setup.settings.map((s) => s.id));
  const learned: Levels = {};
  const lessons: Learned[] = [];
  /** How far to go in one thing, when the printer has the settings for it. */
  const step = (axis: Axis, ...needs: string[]) => (needs.every((id) => known.has(id)) ? (levels[axis] ?? 0) : 0);
  const learn = (level: number, lesson: Learned) => {
    learned[lesson.axis] = level;
    lessons.push(lesson);
  };
  const layer = layerFor(taste, facts);
  // Thicker layers hold on to each other better; only looks would want them thinner.
  if (wants(answers, "strong") && (taste === "fast" || taste === "balanced") && layer.mm < LAYER.balanced[0]) {
    layer.mm = LAYER.balanced[0];
    layer.why = "thick";
  }
  const wanted = layer.mm * (nozzle / 0.4);
  const usual =
    presets.find((p) => p.name === plate.process) ??
    presets.reduce<ProcessInfo | null>(
      (best, p) => (best && Math.abs(best.layerHeight - wanted) <= Math.abs(p.layerHeight - wanted) ? best : p),
      null,
    );
  if (!usual) return null;
  // On straight walls a thinner layer changes nothing you can see.
  const finer =
    step("layer") > 0 && facts.slopedShare >= STRAIGHT
      ? presets.filter((p) => p.layerHeight < usual.layerHeight - 1e-6).sort((a, b) => b.layerHeight - a.layerHeight)[0]
      : undefined;
  const process = finer ?? usual;
  if (finer) learn(1, { id: "learned", axis: "layer", mm: finer.layerHeight });
  const h = process.layerHeight;
  const own = (id: string) => Number(process.values[id] ?? 0);
  const values: Record<string, SettingValue> = { ...plate.overrides };
  // Told only when taller layers turned out slower.
  const reasons: Reason[] = [{ id: "layer", mm: h, why: plate.process ? "balanced" : layer.why }];

  const strength = strengthFor(answers);
  const inside = setup.strengths.find((s) => s.id === strength)?.values ?? {};
  Object.assign(values, inside);
  // Slower to print, but it bends the same way everywhere, which is what a soft material is for.
  if (soft({ filaments }) && values.sparse_infill_pattern !== "lightning") values.sparse_infill_pattern = "gyroid";
  // Opens up in the middle of a large part: a tenth of the time and a sixth of the plastic of a 140 mm block.
  else if (taste === "fast" && purpose === "sell" && facts.largestMm > BIG_MM) values.sparse_infill_pattern = "adaptivecubic";
  /** Walls that add up to this much, for the nozzle in place. */
  const wallsOf = (mm: number) => Math.min(MOST_WALLS, Math.ceil(mm / (nozzle * 1.05) - 1e-6));
  const stronger = step("strength", "wall_loops", "sparse_infill_density");
  let walls = Math.max(Number(inside.wall_loops ?? own("wall_loops")), purpose === "sell" || taste === "extreme" ? 3 : 0);
  if (wants(answers, "strong")) walls = Math.max(walls + 1, wallsOf(STRONG_WALL_MM));
  if (wants(answers, "light")) walls = Math.min(walls, purpose === "use" ? 3 : 2);
  if (wants(answers, "water")) walls = Math.max(walls, wallsOf(TIGHT_WALL_MM));
  if (stronger > 0) {
    walls += stronger;
    const infill = Number(values.sparse_infill_density ?? own("sparse_infill_density"));
    values.sparse_infill_density = Math.max(infill, Math.min(MOST_INFILL, infill + 10 * stronger));
    learn(stronger, { id: "learned", axis: "strength", walls, infill: values.sparse_infill_density });
  }
  values.wall_loops = walls;
  const tight = wants(answers, "water");
  // Thin layers need more of them for the same closed top and bottom.
  // Presets of tall layers have as many of them as the others, which only makes a thicker top.
  const usualTop = taste === "fast" ? Math.min(own("top_shell_layers"), Math.max(3, Math.ceil(QUICK_TOP_MM / h - 1e-6))) : own("top_shell_layers");
  values.top_shell_layers = Math.max(usualTop, Number(inside.top_shell_layers ?? 0), Math.ceil((tight ? TIGHT_SHELL_MM : TOP_MM) / h - 1e-6));
  const thicker = step("top", "top_shell_layers");
  if (thicker > 0) {
    values.top_shell_layers += thicker;
    learn(thicker, { id: "learned", axis: "top", layers: values.top_shell_layers });
  }
  values.bottom_shell_layers = Math.max(own("bottom_shell_layers"), Number(inside.bottom_shell_layers ?? 0), Math.ceil((tight ? TIGHT_SHELL_MM : BOTTOM_MM) / h - 1e-6));
  reasons.push({
    id: "strength",
    walls,
    infill: Number(values.sparse_infill_density ?? own("sparse_infill_density")),
    purpose,
    light: strength === "light",
  });

  if (plate.turned > 0) reasons.push({ id: "turned", count: plate.turned, less: plate.overhangLess });
  if (plate.supportless) values.enable_support = false;
  const gap = plate.supportless ? 0 : step("gap", "enable_support", "support_top_z_distance", "support_threshold_angle");
  // Closer supports, and also under what leans less; farther ones only matter where there are supports.
  if (gap < 0) {
    Object.assign(values, { enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: false });
    values.support_threshold_angle = Math.min(60, (own("support_threshold_angle") || 30) - 10 * gap);
  }
  if (gap !== 0 && values.enable_support === true) {
    const mm = Math.round(Math.max(0.1, (own("support_top_z_distance") || 0.2) + 0.05 * gap) * 100) / 100;
    values.support_top_z_distance = mm;
    learn(gap, { id: "learned", axis: "gap", mm, closer: gap < 0 });
  }
  reasons.push(plate.supportless ? { id: "supportless" } : { id: "supports", on: values.enable_support === true });
  const grip = step("grip", "brim_type", "brim_width");
  if (grip > 0) {
    const mm = values.brim_type === "outer_only" ? Number(values.brim_width ?? 8) + 4 * grip : 1 + 4 * grip;
    values.brim_type = "outer_only";
    values.brim_width = mm;
    const start = own("initial_layer_speed");
    const slow = grip > 1 && known.has("initial_layer_speed") && start > SLOWEST_START;
    if (slow) values.initial_layer_speed = Math.max(SLOWEST_START, Math.round(start * 0.6));
    learn(grip, { id: "learned", axis: "grip", mm, slow });
  }
  if (values.brim_type === "outer_only") reasons.push({ id: "brim" });

  const pretty = taste === "beautiful" || taste === "extreme";
  const ironingTime = facts.flatTopMm2 / ((own("ironing_spacing") || 0.15) * (own("ironing_speed") || 20));
  const ironing = pretty && purpose !== "use" && facts.flatTopMm2 >= FLAT_TOP_MM2 && (taste === "extreme" || ironingTime <= LONG_IRONING_S);
  const ironAll = taste === "extreme" && ironingTime <= LONG_IRONING_S;
  values.ironing_type = ironing ? (ironAll ? "top" : "topmost") : "no ironing";
  if (ironing) reasons.push({ id: "ironing", all: ironAll });

  const ramp = taste === "extreme" && facts.roundWalls;
  values.seam_slope_type = ramp ? "external" : "none";
  if (ramp) reasons.push({ id: "seam" });

  const precise = purpose === "use" || taste === "extreme" || wants(answers, "fits");
  values.precise_outer_wall = precise;
  if (precise) reasons.push({ id: "precise" });

  if (pretty || wants(answers, "fits")) {
    const usually = own("outer_wall_speed");
    // Slow is relative: 60 mm/s is a crawl for one printer and all another has.
    const [limit, part] = taste === "extreme" ? [SLOW_WALL, 0.7] : [CALM_WALL, 0.85];
    const speed = usually ? Math.min(usually, limit, Math.max(SLOWEST_WALL, Math.round((usually * part) / 5) * 5)) : limit;
    values.outer_wall_speed = speed;
    reasons.push({ id: "slowWall", speed });
  }
  const calmer = step("wall", "outer_wall_speed");
  const speed = Number(values.outer_wall_speed ?? own("outer_wall_speed"));
  if (calmer > 0 && speed > SLOWEST_WALL) {
    const slower = Math.max(SLOWEST_WALL, Math.round((speed * 0.75 ** calmer) / 5) * 5);
    values.outer_wall_speed = slower;
    learn(calmer, { id: "learned", axis: "wall", speed: slower });
  }

  if (facts.thinWallMm !== null) {
    values.wall_generator = "arachne";
    reasons.push({ id: "thinWalls", mm: facts.thinWallMm });
  }

  const settled = decide({
    answers,
    facts,
    setup,
    process,
    values: Object.fromEntries(Object.entries(values).filter(([id]) => known.has(id))),
    lessons: new Set(Object.keys(learned).flatMap((axis) => LEARNED_SETTINGS[axis as Axis])),
    current,
    filaments,
    spools: plate.spools ?? 1,
  });
  const told = new Set(settled.decisions.filter((d) => d.usual !== undefined && HEADLINES.has(d.why)).map((d) => d.why));
  if (facts.holeMm === null) told.delete("holes");
  for (const why of told) reasons.push({ id: "because", why });
  // Each request gets its answer, first of all.
  const granted = (answers.wishes ?? []).flatMap((wish): Reason[] => {
    // The other case is a caution.
    if (wish === "heat") return filaments[0] && filaments.every((f) => standsSun(f.material)) ? [{ id: "standsHeat", material: filaments[0].material }] : [];
    // Walls that hold water take the plastic it would save.
    if (wish === "light" && wants(answers, "water")) return [];
    return wish === "release" && settled.values.enable_support !== true ? [] : [{ id: "wish", wish }];
  });
  const now = (id: string) => settled.values[id] ?? current[id] ?? process.values[id];
  const vase = current.spiral_mode === true;

  // Only what differs from its preset.
  const changed = Object.entries(settled.values).filter(([id, v]) => known.has(id) && process.values[id] !== v);
  const applied = (id: string) => known.has(id);
  return {
    taste,
    process: process.name,
    values: Object.fromEntries(changed),
    tuning: settled.tuning,
    decisions: settled.decisions,
    learned,
    reasons: (vase ? [...granted, { id: "vase" } as const] : [...lessons, ...granted, ...reasons]).filter((r) => {
      if (r.id in SAME_AS && learned[SAME_AS[r.id]!] !== undefined) return false;
      // What the person asked for says it already.
      if (r.id === "strength" && (wants(answers, "strong") || wants(answers, "light"))) return false;
      if (r.id === "precise" && wants(answers, "fits")) return false;
      if (r.id === "ironing") return applied("ironing_type") && now("ironing_type") !== "no ironing";
      if (r.id === "seam") return applied("seam_slope_type") && now("seam_slope_type") !== "none";
      if (r.id === "precise") return applied("precise_outer_wall") && now("precise_outer_wall") === true;
      if (r.id === "slowWall") return applied("outer_wall_speed");
      if (r.id === "thinWalls") return applied("wall_generator");
      return true;
    }),
  };
}

/** Reasons of the rules that show without opening the whole list: they change what the person sees or waits for. */
const HEADLINES: ReadonlySet<Why> = new Set<Why>([
  "adaptive",
  "seamBack",
  "flatUnder",
  "easyRelease",
  "warpBrim",
  "gentleStart",
  "steady",
  "holes",
  "interlock",
  "hotFlow",
  "hotBond",
  "coolDetail",
  "lessFan",
  "coolLayers",
  "warpInfill",
  "noIroning",
]);

/** What each lesson changes. */
const LEARNED_SETTINGS: Record<Axis, string[]> = {
  grip: ["brim_type", "brim_width"],
  layer: ["layer_height"],
  wall: ["outer_wall_speed"],
  gap: ["support_top_z_distance"],
  top: ["top_shell_layers"],
  strength: ["wall_loops", "sparse_infill_density"],
};

/** The usual reasons a lesson takes the place of. */
const SAME_AS: Partial<Record<Reason["id"], Axis>> = { layer: "layer", strength: "strength", slowWall: "wall", brim: "grip", supports: "gap" };

/** Up to three recipes, quickest first; ones that would print the same are shown once. */
export function recipesFor(
  answers: Answers,
  facts: PartFacts,
  setup: PrinterSetup,
  plate: PlateAdvice,
  /** What earlier prints taught for each answer. */
  learnedFor: (answers: Answers) => Levels = () => ({}),
): Recipe[] {
  const out: Recipe[] = [];
  const seen = new Map<string, number>();
  for (const taste of tastesAround(answers.taste)) {
    const one = { ...answers, taste };
    const recipe = recipeFor(one, facts, setup, plate, learnedFor(one));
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

/** Warps and cracks in the cold air of a room; a small part has little to pull with. */
const DRAFTY_MM = 40;

export interface Loaded {
  /** Filaments of this print. */
  filaments: readonly FilamentInfo[];
  /** What each slot holds, from 1. */
  slots?: readonly { slot: number; filament: FilamentInfo }[];
}

/** Its material, or its name when only that says what is mixed in it ("PLA Glow"). */
const called = (f: FilamentInfo) => (isFilled({ ...f, name: "", needsHardness: 0 }) ? f.material : f.name.split("@")[0]!.trim());

/** What would go wrong whatever the settings, the surest failure first. */
export function cautionsFor(answers: Answers, facts: PartFacts, setup: PrinterSetup, { filaments, slots = [] }: Loaded): Caution[] {
  const out: Caution[] = [];
  const { machine } = setup;
  const nozzle = machine.nozzleDiameter || 0.4;
  if (facts.thinWallMm !== null && facts.thinWallMm < nozzle * 0.75) out.push({ id: "tooThin", mm: facts.thinWallMm, nozzle });
  const pair = unmixable(filaments);
  if (pair) out.push({ id: "unmixable", one: pair[0], other: pair[1] });
  const grainy = filaments.find(isFilled);
  if (grainy && nozzle < 0.4 - 1e-6) out.push({ id: "clogs", material: called(grainy), nozzle });
  const hard = machine.nozzleHardness ?? null;
  const rough = filaments.find((f) => wearsNozzle(f) && (hard === null || hard < Math.max(40, f.needsHardness ?? 0)));
  if (rough) out.push({ id: "wears", material: called(rough), sure: hard !== null });
  if (wants(answers, "heat"))
    for (const f of filaments) {
      const celsius = givesWayAt(f.material);
      if (celsius === null || standsSun(f.material)) continue;
      const better = slots.find((s) => standsSun(s.filament.material) && !(machine.enclosed === false && SHRINKS.test(s.filament.material)));
      out.push({ id: "heat", material: f.material, celsius, ...(better ? { better: { slot: better.slot, material: better.filament.material } } : {}) });
      break;
    }
  const drafty = machine.enclosed === false && facts.largestMm > DRAFTY_MM ? filaments.find((f) => SHRINKS.test(f.material)) : undefined;
  if (drafty) out.push({ id: "open", material: drafty.material });
  const limp = machine.changer ? filaments.find(jamsChanger) : undefined;
  if (limp) out.push({ id: "byHand", material: limp.material, changer: machine.changer! });
  const thirsty = filaments.find((f) => drinksWater(f.material));
  if (thirsty) out.push({ id: "dry", material: thirsty.material });
  return out;
}
