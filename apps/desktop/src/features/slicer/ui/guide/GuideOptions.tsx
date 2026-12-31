import { TriangleAlert } from "@/components/icons";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { formatDuration, formatGrams, formatMoney } from "@/lib/format";
import { useHelp } from "@/lib/helpPrefs";
import { errorMessage } from "../../errors";
import type { Answers, Purpose, Recipe, Taste } from "../../guide/recipe";
import { cautionText, reasonKey, reasonText } from "../../guide/texts";
import { wishesFor, type Wish } from "../../guide/wishes";
import { useSlicer } from "../../SlicerContext";
import { FloatingNotice } from "../FloatingNotice";
import { usePrintOut } from "../usePrintOut";
import { AllDecisions } from "./AllDecisions";
import { GuideTrouble, Looking } from "./GuideTrouble";
import { LayerFigure } from "./LayerFigure";
import { runOf, useGuideRuns, type Run } from "./useGuideRuns";
import { Wishes } from "./Wishes";

/** What was asked for beside its quicker and prettier neighbours: pictures, time and cost instead of settings. */
export function GuideOptions({
  answers,
  onChange,
  onWishes,
  onClose,
}: {
  answers: Answers;
  onChange: () => void;
  onWishes: (wishes: Wish[]) => void;
  onClose: () => void;
}) {
  const { state, dispatch, actions } = useSlicer();
  const out = usePrintOut();
  const explain = useHelp("explain");
  const { plan, runs, error, again } = useGuideRuns(answers, true);
  const [taste, setTaste] = useState<Taste>(answers.taste);

  const recipes = plan?.recipes ?? [];
  const recipe = recipes.find((r) => r.taste === taste);
  const run = recipe && runOf(runs, recipe);
  const failures = recipes.map((r) => runOf(runs, r)).filter((r) => r.status === "failed");
  const failed = error ?? (recipes.length > 0 && failures.length === recipes.length ? failures[0]!.error : null);
  const trouble = failed !== null || (plan !== null && recipes.length === 0);

  const choose = (print: boolean) => {
    if (!plan || !recipe || run?.status !== "done") return;
    actions.guideChoose(plan, recipe, run.result);
    onClose();
    if (print) out.print("guided");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-5xl" closeLabel={t.guide.close}>
        <DialogHeader>
          <DialogTitle className="font-display text-2xl tracking-[-0.03em]">{t.guide.title}</DialogTitle>
          <DialogDescription>{t.guide.subtitle}</DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-5">
          {trouble ? (
            <GuideTrouble plan={plan} error={failed} again={again} />
          ) : !plan ? (
            <div className="flex h-80 items-center justify-center">
              <Looking answers={answers} />
            </div>
          ) : (
            <>
              <RadioGroup
                aria-label={t.guide.options}
                value={taste}
                onValueChange={(v) => setTaste(v as Taste)}
                className="gap-3"
                style={{ gridTemplateColumns: `repeat(${recipes.length}, minmax(0, ${recipes.length === 1 ? "26rem" : "1fr"}))` }}
              >
                {recipes.map((r) => (
                  <Option key={r.taste} recipe={r} run={runOf(runs, r)} purpose={answers.purpose} asked={r.taste === answers.taste} />
                ))}
              </RadioGroup>

              {run?.status === "done" && <FloatingNotice slice={run.result.summary} />}
              <Wishes offered={wishesFor(answers, plan.facts, recipe)} chosen={answers.wishes ?? []} onChange={onWishes} />

              {plan.cautions.map((c) => (
                <Note
                  key={c.id}
                  text={cautionText(c)}
                  action={c.id === "heat" && c.better ? t.guide.wishes.useInstead(c.better.material) : undefined}
                  onAction={() => {
                    if (c.id !== "heat" || !c.better) return;
                    dispatch({ type: "setObjectFilament", ids: state.objects.map((o) => o.id), filament: c.better.slot });
                    again();
                  }}
                />
              ))}
              {plan.misfits.length > 0 && (
                <Note
                  text={t.guide.cautions.misfits(plan.misfits.length)}
                  action={t.guide.shrink}
                  onAction={() => {
                    for (const id of plan.misfits) actions.scaleObjectToFit(id);
                    again();
                  }}
                />
              )}

              {explain && recipe && (
                <section aria-live="polite">
                  <h3 className="text-sm font-semibold">{t.guide.why}</h3>
                  <ul className="mt-2 grid grid-cols-2 gap-x-8 gap-y-2 text-sm text-pretty text-muted-foreground max-[760px]:grid-cols-1">
                    {plan.repaired > 0 && <li>{t.guide.reasons.repaired(plan.repaired)}</li>}
                    {recipe.reasons.map((reason) => (
                      <li key={reasonKey(reason)} className={reason.id === "learned" ? "text-foreground" : undefined}>
                        {reasonText(reason)}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {explain && recipe && <AllDecisions decisions={recipe.decisions} />}
            </>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" className="mr-auto" onClick={onChange}>
            {t.guide.change}
          </Button>
          {!trouble && (
            <>
              <Button variant="outline" disabled={run?.status !== "done"} onClick={() => choose(false)}>
                {t.guide.layers}
              </Button>
              <Button disabled={run?.status !== "done"} onClick={() => choose(true)}>
                {out.label}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Something to know before printing, and what solves it when one tap can. */
function Note({ text, action, onAction }: { text: string; action?: string; onAction: () => void }) {
  return (
    <div className="flex items-start gap-2 text-sm text-pretty">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="flex flex-col items-start gap-2">
        <p>{text}</p>
        {action && (
          <Button variant="outline" size="sm" onClick={onAction}>
            {action}
          </Button>
        )}
      </div>
    </div>
  );
}

function Option({ recipe, run, purpose, asked }: { recipe: Recipe; run: Run; purpose: Purpose; asked: boolean }) {
  const { label } = t.guide.tastes[recipe.taste];
  const done = run.status === "done" ? run : null;
  return (
    <RadioCard value={recipe.taste} className="gap-3 rounded-3xl bg-card/70 p-2 shadow-[inset_0_0_0_1px_var(--border)] hover:bg-card data-[state=checked]:bg-primary/12 data-[state=checked]:shadow-[inset_0_0_0_2px_var(--ring)]">
      <span className="stage relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-2xl">
        {done?.whole ? (
          <img src={done.whole} alt={t.guide.pictureOf(label)} className="size-full animate-in object-contain p-2 duration-300 fade-in" />
        ) : run.status === "failed" ? (
          <span className="px-4 text-center text-xs text-muted-foreground">
            {t.guide.failed}. {errorMessage(run.error)}
          </span>
        ) : (
          <span role="status" className="flex flex-col items-center gap-3">
            <LayerFigure purpose={purpose} taste={recipe.taste} loop className="h-16" />
            <span className="text-shimmer text-sm font-medium">{t.guide.slicing}</span>
          </span>
        )}
        {done?.closeup && (
          <img
            src={done.closeup}
            alt={t.guide.closeup}
            className="stage absolute right-2.5 bottom-2.5 aspect-square h-[44%] animate-in rounded-full object-cover shadow-pop duration-300 fade-in"
          />
        )}
      </span>
      <span className="flex w-full flex-col gap-2 px-2 pb-2">
        <span className="flex items-center gap-2">
          <RadioDot />
          <span className="text-sm font-semibold">{label}</span>
          {asked && <span className="ml-auto text-xs text-muted-foreground">{t.guide.asked}</span>}
        </span>
        <span className="font-num text-xl leading-none font-semibold">{done ? formatDuration(done.result.summary.printSeconds) : "–"}</span>
        <span className="font-num text-sm text-muted-foreground">
          {done ? `${formatMoney(done.result.cost.total)} · ${formatGrams(done.result.summary.gramsPerFilament.reduce((a, b) => a + b, 0))}` : "–"}
        </span>
      </span>
    </RadioCard>
  );
}
