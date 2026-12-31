import { levelsFor } from "../../learn/adjust";
import type { PrintRecord } from "../../learn/prints";
import { bedOf, partsOnPlate } from "../geometry";
import { planPerfectPlate, type MeshBuffers, type PreparePerfectOptions } from "../preparePerfect";
import type { PlateObject } from "../state";
import type { FilamentInfo, PrinterSetup, SettingValue } from "../types";
import { readParts, type PartFacts } from "./facts";
import { cautionsFor, recipeFor, recipesFor, type Answers, type Caution, type Loaded, type Recipe } from "./recipe";
import { works } from "./wishes";

export interface GuidePlan {
  answers: Answers;
  facts: PartFacts;
  /** Quickest first; empty when nothing fits on the plate. */
  recipes: Recipe[];
  places: ReturnType<typeof planPerfectPlate>["places"];
  cautions: Caution[];
  /** Parts larger than the printer, or with no room left on the plate. */
  misfits: number[];
  repaired: number;
  materials: readonly string[];
  /** The same recipe with supports, for a slice that came out with something starting in the air. */
  propped: (recipe: Recipe) => Recipe | null;
  /** The quick recipe with the layers of `like`, for when taller ones turned out slower. */
  swifter: (like: Recipe) => Recipe | null;
}

/** The settings with the printer's own angle for supports. */
export function ownAngle(setup: PrinterSetup, current: Record<string, SettingValue>): Record<string, SettingValue> {
  const own = setup.processes.find((p) => p.name === setup.defaultProcess)?.values.support_threshold_angle;
  return own === undefined ? current : { ...current, support_threshold_angle: own };
}

/** Everything Brix works out from two answers and the parts on the plate; nothing changes until a recipe is chosen. */
export function planGuide(
  answers: Answers,
  objects: readonly PlateObject[],
  meshLookup: (id: number) => MeshBuffers | undefined,
  setup: PrinterSetup,
  current: Record<string, SettingValue>,
  options: PreparePerfectOptions & {
    thinWalls?: ReadonlyMap<number, number>;
    /** Filaments the parts use. */
    filaments: readonly FilamentInfo[];
    spools: number;
    repaired: number;
    /** What each slot holds, to offer one that suits better. */
    loaded?: Loaded["slots"];
    /** Earlier prints, to learn from. */
    prints?: readonly PrintRecord[];
  },
): GuidePlan {
  // Brix may have changed this one the last time: he looks at the parts with the printer's own.
  const values = ownAngle(setup, current);
  const plate = planPerfectPlate(objects, meshLookup, setup.machine, values, { ...options, keepSize: true, strong: works(answers) });
  const at = new Map(plate.places.map((p) => [p.id, p]));
  const placed = objects.filter((o) => o.printable !== false).map((o) => ({ ...o, ...at.get(o.id) }));
  const { inside, outside } = partsOnPlate(placed, bedOf(setup.machine), setup.machine.maxHeight);
  const angle = Number(values.support_threshold_angle ?? 45);
  const facts = readParts(inside, meshLookup, angle >= 15 && angle <= 75 ? angle : 45, options.thinWalls, options.falls);
  const advice = {
    overrides: plate.overrides,
    turned: plate.report.oriented,
    overhangLess: plate.report.savings.overhangReductionPct,
    supportless: current.brixell_supportless === true,
    current,
    filaments: options.filaments,
    spools: options.spools,
  };
  const { prints = [], filaments } = options;
  const materials = [...new Set(filaments.map((f) => f.material))];
  const learned = (a: Answers) => levelsFor(prints, { ...a, machine: setup.machine.name, materials, lowAdhesion: facts.lowAdhesion });
  return {
    answers,
    facts,
    recipes: inside.length > 0 ? recipesFor(answers, facts, setup, advice, learned) : [],
    places: plate.places,
    cautions: cautionsFor(answers, facts, setup, { filaments, slots: options.loaded }),
    misfits: outside.map((o) => o.id),
    repaired: options.repaired,
    materials,
    swifter: ({ process }) => {
      const one: Answers = { ...answers, taste: "fast" };
      return recipeFor(one, facts, setup, { ...advice, process }, learned(one));
    },
    propped: ({ taste }) => {
      if (advice.supportless) return null;
      const one = { ...answers, taste };
      const overrides = { ...advice.overrides, enable_support: true, support_type: "tree(auto)", support_on_build_plate_only: false };
      const made = recipeFor(one, facts, setup, { ...advice, overrides }, learned(one));
      return made && { ...made, reasons: made.reasons.map((r) => (r.id === "supports" ? { id: "propped" as const } : r)) };
    },
  };
}
