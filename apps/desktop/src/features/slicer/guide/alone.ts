import type { SliceResult } from "../types";
import type { PartFacts } from "./facts";
import type { GuidePlan } from "./plan";
import type { Answers, Recipe, Taste } from "./recipe";

/** What the shape of the part told, for when nobody answers the questions. */
export type Sign = "holes" | "frame" | "cup" | "shape" | "plain";

/** Share of leaning surface that makes a part something to look at. */
const SHAPED = 0.18;
/** Under this the walls are straight, and layers of any height look alike. */
const STRAIGHT = 0.04;
/** Larger round holes are openings, not where a screw or an axle goes. */
const SCREW_MM = 12;
/** A hook, a bracket or a frame fills less of the box around it than this. */
const FRAME = 0.5;

/** Whoever does not know the part yet, before looking at it. */
const START: Answers = { purpose: "sell", taste: "balanced", wishes: [] };

/** The answers a specialist would guess from the part in their hands. */
export function readAnswers(facts: PartFacts): { answers: Answers; sign: Sign } {
  const as = (sign: Sign, answers: Partial<Answers> = {}) => ({ sign, answers: { ...START, ...answers } });
  // A lid is open and round too, but holds nothing.
  if (facts.vessel && facts.roundWalls && facts.heightMm > facts.largestMm * 0.5) return as("cup", { wishes: ["water"] });
  if (facts.slopedShare >= SHAPED) return as("shape", { purpose: "display" });
  if (facts.holeMm !== null && facts.holeMm <= SCREW_MM) return as("holes", { purpose: "use" });
  if (!facts.vessel && facts.solid < FRAME) return as("frame", { purpose: "use" });
  return as("plain");
}

const QUICK_ENOUGH_S = 2 * 3600;
const SAVES = 0.15;
const WAITS = 0.3;
const WAITS_S = 20 * 60;

/** What may turn out better than the balanced one: finer where layers show, quicker where they do not. */
export function rivalOf(facts: PartFacts, answers: Answers, seconds: number): Taste | null {
  // Finer layers do not make a part that works any better.
  if (answers.purpose === "use") return null;
  if (facts.slopedShare >= STRAIGHT) return "beautiful";
  return seconds > QUICK_ENOUGH_S ? "fast" : null;
}

/** Whether the rival is worth what it costs, or saves enough of the time. */
export const isBetter = (rival: Taste, seconds: number, usual: number) =>
  rival === "fast" ? seconds <= usual * (1 - SAVES) : seconds <= usual + Math.max(WAITS_S, usual * WAITS);

export interface Hands {
  plan: (answers: Answers) => Promise<GuidePlan | null>;
  slice: (plan: GuidePlan, recipe: Recipe) => Promise<SliceResult>;
  /** False once the person left. */
  live: () => boolean;
}

/** Slices a recipe; when the lines show something that would fall, once more with supports. */
export async function sliceSafely(plan: GuidePlan, recipe: Recipe, { slice, live }: Pick<Hands, "slice" | "live">): Promise<{ recipe: Recipe; result: SliceResult }> {
  const result = await slice(plan, recipe);
  if (!result.summary.floatingStarts?.length || !live()) return { recipe, result };
  const propped = plan.propped(recipe);
  return propped ? { recipe: propped, result: await slice(plan, propped) } : { recipe, result };
}

export interface Alone {
  plan: GuidePlan;
  sign: Sign;
  /** null when nothing fits on the plate. */
  chosen: { recipe: Recipe; result: SliceResult } | null;
}

/** Everything from the part alone: reads it, slices what suits it, measures the rival and keeps the better one. */
export async function chooseAlone(hands: Hands): Promise<Alone | null> {
  const first = await hands.plan(START);
  if (!first || !hands.live()) return null;
  const { answers, sign } = readAnswers(first.facts);
  // What the part is for may turn it another way, so it is looked at again.
  const plan = await hands.plan(answers);
  if (!plan || !hands.live()) return null;
  const of = (taste: Taste) => plan.recipes.find((r) => r.taste === taste);
  const usual = of(answers.taste) ?? plan.recipes[0];
  if (!usual) return { plan, sign, chosen: null };
  let chosen = await sliceSafely(plan, usual, hands);
  const seconds = chosen.result.summary.printSeconds;
  const rival = rivalOf(plan.facts, answers, seconds);
  const other = rival && of(rival);
  if (other && other !== usual && hands.live()) {
    // The first one is good already: a rival that fails to slice changes nothing.
    const tried = await sliceSafely(plan, other, hands).catch(() => null);
    if (tried && isBetter(other.taste, tried.result.summary.printSeconds, seconds)) chosen = tried;
  }
  return { plan, sign, chosen };
}
