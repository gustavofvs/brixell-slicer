import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n/pt-BR";
import { useHelp } from "@/lib/helpPrefs";
import type { Answers } from "../../guide/recipe";
import { cautionText, reasonText } from "../../guide/texts";
import { useSlicer } from "../../SlicerContext";
import { useShell } from "../ShellContext";
import { GUIDE_TOAST } from "./toast";
import { GuideTrouble, Looking } from "./GuideTrouble";
import { runOf, useGuideRuns } from "./useGuideRuns";

/** Without the comparison: slices what was asked for and shows it. */
export function GuideDirect({ answers, onClose }: { answers: Answers; onClose: () => void }) {
  const { actions } = useSlicer();
  const { setPrinting } = useShell();
  const explain = useHelp("explain");
  const { plan, runs, error, again } = useGuideRuns(answers, false);
  const recipe = plan?.recipes.find((r) => r.taste === answers.taste);
  const run = recipe && runOf(runs, recipe);
  const chosen = useRef(false);

  useEffect(() => {
    if (!plan || !recipe || run?.status !== "done" || chosen.current) return;
    chosen.current = true;
    actions.guideChoose(plan, recipe, run.result);
    for (const c of plan.cautions) toast.warning(cautionText(c), { duration: 10_000 });
    if (plan.misfits.length > 0) toast.warning(t.guide.cautions.misfits(plan.misfits.length), { duration: 10_000 });
    toast.success(t.guide.done(t.guide.tastes[answers.taste].label), {
      description: explain ? recipe.reasons.slice(0, 2).map(reasonText).join(" ") : undefined,
      id: GUIDE_TOAST,
      duration: 10_000,
      action: { label: t.guide.print, onClick: () => setPrinting("guided") },
    });
    onClose();
  }, [plan, recipe, run, actions, answers.taste, explain, setPrinting, onClose]);

  const failed = error ?? (run?.status === "failed" ? run.error : null);
  if (failed || (plan && !recipe)) return <GuideTrouble plan={plan} error={failed} again={again} />;
  return plan ? <InlineLoader size="md" label={t.guide.slicing} /> : <Looking />;
}
