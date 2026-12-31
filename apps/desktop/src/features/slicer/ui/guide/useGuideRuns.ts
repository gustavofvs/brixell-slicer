import { useCallback, useEffect, useState } from "react";
import { api, asAppError } from "../../api";
import { sliceSafely } from "../../guide/alone";
import type { GuidePlan } from "../../guide/plan";
import type { Answers, Recipe, Taste } from "../../guide/recipe";
import { useSlicer } from "../../SlicerContext";
import type { AppError, SliceResult } from "../../types";

export type Run =
  | { status: "waiting" | "slicing" }
  | { status: "failed"; error: AppError }
  | { status: "done"; result: SliceResult; whole: string | null; closeup: string | null };

export interface Runs {
  /** null while Brix looks at the parts. */
  plan: GuidePlan | null;
  runs: Partial<Record<Taste, Run>>;
  /** Looking at the parts failed. */
  error: AppError | null;
  again: () => void;
}

const NONE: Runs["runs"] = {};
const WAITING: Run = { status: "waiting" };
/** Drawn at twice the size of a card, for sharp screens. */
const PICTURE = { width: 640, height: 480, closeup: 280 };

export const runOf = (runs: Runs["runs"], recipe: Recipe): Run => runs[recipe.taste] ?? WAITING;

/**
 * Looks at the parts and slices the options one by one, the one asked for first,
 * so it can be chosen while the others are still on their way.
 */
export function useGuideRuns(answers: Answers, compare: boolean): Runs {
  const { state, actions } = useSlicer();
  const [plan, setPlan] = useState<GuidePlan | null>(null);
  const [made, setMade] = useState<{ answers: Answers; runs: Runs["runs"] }>({ answers, runs: {} });
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { guidePlan, guideSlice } = actions;
  // Joined, so that a new array with the same colours does not start over.
  const colors = state.slots.map((s) => s.color).join();

  useEffect(() => {
    let live = true;
    let busy = false;
    const urls: string[] = [];
    const put = (taste: Taste, run: Run) => 
      live && setMade((m) => ({ answers, runs: { ...(m.answers === answers ? m.runs : {}), [taste]: run } }));
    const url = (file: Blob | null) => {
      if (!file) return null;
      const made = URL.createObjectURL(file);
      urls.push(made);
      return made;
    };
    void (async () => {
      let next: GuidePlan | null;
      try {
        next = await guidePlan(answers);
      } catch (e) {
        if (live) setError(asAppError(e));
        return;
      }
      if (!live || !next) return;
      setPlan(next);
      const times: Partial<Record<Taste, number>> = {};
      const swap = (recipe: Recipe) => live && setPlan((p) => p && { ...p, recipes: p.recipes.map((r) => (r.taste === recipe.taste ? recipe : r)) });
      const slice = async (recipe: Recipe) => {
        const made = await sliceSafely(next, recipe, { slice: guideSlice, live: () => live });
        const seconds = made.result.summary.printSeconds;
        const before = times[recipe.taste];
        if (before !== undefined && seconds >= before) return null;
        times[recipe.taste] = seconds;
        if (made.recipe !== next.recipes.find((r) => r.taste === recipe.taste)) swap(made.recipe);
        return made;
      };
      const asked = next.recipes.filter((r) => r.taste === answers.taste);
      const others = compare ? next.recipes.filter((r) => r.taste !== answers.taste) : [];
      let swifter: Recipe | null | undefined;
      const queue = [...asked, ...others];
      for (const recipe of queue) {
        if (!live) return;
        const again = recipe === swifter;
        if (!again) put(recipe.taste, { status: "slicing" });
        busy = true;
        let result: SliceResult;
        try {
          const made = await slice(recipe);
          if (!made) continue;
          ({ result } = made);
        } catch (e) {
          if (!live) return;
          if (again) continue;
          put(recipe.taste, { status: "failed", error: asAppError(e) });
          continue;
        } finally {
          busy = false;
        }
        if (!live) return;
        put(recipe.taste, { status: "done", result, whole: null, closeup: null });
        if (!compare) return;
        // Thin walls and flat parts can take longer in taller layers: the quick one then gets the layers of the next.
        const [quick, usual] = [times.fast, times.balanced];
        if (!swifter && quick !== undefined && usual !== undefined && quick >= usual) {
          const like = next.recipes.find((r) => r.taste === "balanced");
          swifter = like && next.swifter(like);
          if (swifter) queue.push(swifter);
        }
        // The numbers are worth showing even when the picture cannot be drawn.
        const pictures = await api
          .slicePictures(result.gcodePath, colors.split(","), PICTURE.width, PICTURE.height, PICTURE.closeup)
          .catch(() => null);
        if (!live) return;
        if (pictures) put(recipe.taste, { status: "done", result, whole: url(pictures.whole), closeup: url(pictures.closeup) });
      }
    })();
    return () => {
      live = false;
      if (busy) void api.cancelSlice().catch(() => undefined);
      for (const made of urls) URL.revokeObjectURL(made);
    };
  }, [answers, compare, attempt, colors, guidePlan, guideSlice]);

  const again = useCallback(() => {
    setPlan(null);
    setMade((m) => ({ ...m, runs: {} }));
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  // What was sliced for other answers no longer counts.
  return { plan, runs: made.answers === answers ? made.runs : NONE, error, again };
}
