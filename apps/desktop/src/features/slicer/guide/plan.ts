import { bedOf, partsOnPlate } from "../geometry";
import { planPerfectPlate, type MeshBuffers, type PreparePerfectOptions } from "../preparePerfect";
import type { PlateObject } from "../state";
import type { PrinterSetup, SettingValue } from "../types";
import { readParts, type PartFacts } from "./facts";
import { cautionsFor, recipesFor, type Answers, type Caution, type Recipe } from "./recipe";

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
}

/** Everything Brix works out from two answers and the parts on the plate; nothing changes until a recipe is chosen. */
export function planGuide(
  answers: Answers,
  objects: readonly PlateObject[],
  meshLookup: (id: number) => MeshBuffers | undefined,
  setup: PrinterSetup,
  current: Record<string, SettingValue>,
  options: PreparePerfectOptions & { thinWalls?: ReadonlyMap<number, number>; materials: readonly string[]; repaired: number },
): GuidePlan {
  const plate = planPerfectPlate(objects, meshLookup, setup.machine, current, { ...options, keepSize: true });
  const at = new Map(plate.places.map((p) => [p.id, p]));
  const placed = objects.filter((o) => o.printable !== false).map((o) => ({ ...o, ...at.get(o.id) }));
  const { inside, outside } = partsOnPlate(placed, bedOf(setup.machine), setup.machine.maxHeight);
  const angle = Number(current.support_threshold_angle ?? 45);
  const facts = readParts(inside, meshLookup, angle >= 15 && angle <= 75 ? angle : 45, options.thinWalls);
  const advice = { overrides: plate.overrides, turned: plate.report.oriented, overhangLess: plate.report.savings.overhangReductionPct };
  return {
    answers,
    facts,
    recipes: inside.length > 0 ? recipesFor(answers, facts, setup, advice) : [],
    places: plate.places,
    cautions: cautionsFor(answers, facts, setup, options.materials),
    misfits: outside.map((o) => o.id),
    repaired: options.repaired,
  };
}
