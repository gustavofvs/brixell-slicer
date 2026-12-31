import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import { api, asAppError } from "../../api";
import { chooseAlone, type Alone } from "../../guide/alone";
import { rememberAnswers } from "../../guide/ask";
import type { Answers } from "../../guide/recipe";
import { cautionText } from "../../guide/texts";
import { useSlicer } from "../../SlicerContext";
import type { AppError } from "../../types";
import { usePrintOut } from "../usePrintOut";
import { GuideTrouble, Looking } from "./GuideTrouble";
import { GUIDE_TOAST } from "./toast";

/** The figure to look at meanwhile: nobody said what the part is for. */
const UNKNOWN: Answers = { purpose: "sell", taste: "balanced" };

/** Nothing asked: Brix reads the part, measures what suits it and leaves the best one ready to print. */
export function GuideAlone({ onClose }: { onClose: () => void }) {
  const { actions } = useSlicer();
  const out = usePrintOut();
  const { guidePlan, guideSlice } = actions;
  const [slicing, setSlicing] = useState(false);
  const [found, setFound] = useState<Alone | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    let busy = false;
    void chooseAlone({
      plan: guidePlan,
      slice: async (plan, recipe) => {
        busy = true;
        setSlicing(true);
        try {
          return await guideSlice(plan, recipe);
        } finally {
          busy = false;
        }
      },
      live: () => live,
    }).then(
      (made) => live && setFound(made),
      (e) => live && setError(asAppError(e)),
    );
    return () => {
      live = false;
      if (busy) void api.cancelSlice().catch(() => undefined);
    };
  }, [attempt, guidePlan, guideSlice]);

  const applied = useRef(false);
  useEffect(() => {
    if (!found?.chosen || applied.current) return;
    applied.current = true;
    const { plan, sign, chosen } = found;
    const { taste } = chosen.recipe;
    actions.guideChoose(plan, chosen.recipe, chosen.result);
    // Offered as "same as last time", to compare it with its neighbours.
    rememberAnswers({ ...plan.answers, taste });
    for (const c of plan.cautions) toast.warning(cautionText(c), { duration: 10_000 });
    if (plan.misfits.length > 0) toast.warning(t.guide.cautions.misfits(plan.misfits.length), { duration: 10_000 });
    toast.success(t.guide.done(t.guide.tastes[taste].label), {
      description: t.guide.alone.signs[sign],
      id: GUIDE_TOAST,
      duration: 10_000,
      action: { label: out.label, onClick: () => out.print("guided") },
    });
    onClose();
  }, [found, actions, out, onClose]);

  const again = () => {
    setFound(null);
    setError(null);
    setSlicing(false);
    setAttempt((n) => n + 1);
  };
  if (error || (found && !found.chosen)) return <GuideTrouble plan={found?.plan ?? null} error={error} again={again} />;
  return <Looking answers={UNKNOWN} slicing={slicing} />;
}
