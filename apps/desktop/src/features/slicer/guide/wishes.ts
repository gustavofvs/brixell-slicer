import type { PartFacts } from "./facts";
import type { Answers, Recipe } from "./recipe";

/** What else may matter to the person, in their words and never in the slicer's. All optional. */
export const WISHES = ["strong", "light", "fits", "heat", "water", "release", "quiet"] as const;
export type Wish = (typeof WISHES)[number];

export const wants = (a: Pick<Answers, "wishes">, wish: Wish) => a.wishes?.includes(wish) === true;

/** It will be pulled, bent or stood on. */
export const works = (a: Pick<Answers, "purpose" | "wishes">) => a.purpose === "use" || wants(a, "strong");

/** Asking for one takes the other away. */
const OPPOSITE: Partial<Record<Wish, Wish>> = { strong: "light", light: "strong" };

export function toggleWish(wishes: readonly Wish[], wish: Wish): Wish[] {
  if (wishes.includes(wish)) return wishes.filter((w) => w !== wish);
  return WISHES.filter((w) => w === wish || (wishes.includes(w) && w !== OPPOSITE[wish]));
}

/** The ones worth offering for these parts; what was asked for already stays in sight. */
export function wishesFor(answers: Answers, facts: PartFacts, recipe?: Recipe): Wish[] {
  const fits: Record<Wish, boolean> = {
    strong: true,
    light: true,
    fits: answers.purpose !== "display" || facts.holeMm !== null,
    heat: true,
    water: facts.vessel,
    release: recipe?.decisions.some((d) => d.id === "enable_support" && d.value === true) === true,
    quiet: true,
  };
  return WISHES.filter((w) => fits[w] || wants(answers, w));
}
