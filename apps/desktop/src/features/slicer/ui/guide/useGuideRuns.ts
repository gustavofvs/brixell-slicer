import { useCallback, useEffect, useState } from "react";
import { api, asAppError } from "../../api";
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
  const [runs, setRuns] = useState<Runs["runs"]>({});
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { guidePlan, guideSlice } = actions;
  // Joined, so that a new array with the same colours does not start over.
  const colors = state.slots.map((s) => s.color).join();

  useEffect(() => {
    let live = true;
    let busy = false;
    const urls: string[] = [];
    const put = (taste: Taste, run: Run) => live && setRuns((r) => ({ ...r, [taste]: run }));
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
      const asked = next.recipes.filter((r) => r.taste === answers.taste);
      const others = compare ? next.recipes.filter((r) => r.taste !== answers.taste) : [];
      for (const recipe of [...asked, ...others]) {
        put(recipe.taste, { status: "slicing" });
        busy = true;
        let result: SliceResult;
        try {
          result = await guideSlice(next, recipe);
        } catch (e) {
          if (!live) return;
          put(recipe.taste, { status: "failed", error: asAppError(e) });
          continue;
        } finally {
          busy = false;
        }
        if (!live) return;
        put(recipe.taste, { status: "done", result, whole: null, closeup: null });
        if (!compare) return;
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
    setRuns({});
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return { plan, runs, error, again };
}
