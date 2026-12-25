import { Check } from "@/components/icons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { PREP_STAGES, type PrepView } from "../prepStages";

const text = () => t.printer.prep;

/** Steps before the first layer: which one runs now, what it is for and how long is left. */
export function PrepSteps({ prep, printMinutes }: { prep: PrepView | null; printMinutes: number | null }) {
  const stage = prep?.stage ?? null;
  const current = stage ? PREP_STAGES.indexOf(stage) : -1;

  return (
    <div className="flex flex-col gap-4">
      <div role="status">
        <p className="text-2xl leading-tight font-medium tracking-[-0.04em] text-balance">{stage ? text().now[stage] : text().unknown}</p>
        <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{stage ? text().why[stage] : text().unknownWhy}</p>
      </div>

      <p className="text-sm tabular-nums">
        {prep?.totalLeft != null
          ? text().startsIn(text().duration(prep.totalLeft))
          : prep?.stageLeft != null
            ? text().stageLeft(text().duration(prep.stageLeft))
            : text().noEstimate}
      </p>

      <ol className="flex flex-col gap-2.5">
        {PREP_STAGES.map((s, i) => {
          const on = i === current;
          // Some steps go by between two readings: what comes before the current one is done all the same.
          const over = i < current || (!!prep && s in prep.done);
          const took = prep?.done[s];
          return (
            <li key={s} aria-current={on ? "step" : undefined} className={cn("flex items-center gap-2.5 text-sm", !on && "text-muted-foreground")}>
              <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
                {over ? (
                  <Check className="size-4 text-success" />
                ) : (
                  <span
                    className={cn("rounded-full", on ? "size-2.5 animate-pulse bg-primary motion-reduce:animate-none" : "size-1.5 bg-muted-foreground/50")}
                  />
                )}
              </span>
              <span className={cn("min-w-0 flex-1", on && "font-medium")}>{text().step[s]}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {on && prep?.stageLeft != null && prep.totalLeft != null
                  ? `~${text().duration(prep.stageLeft)}`
                  : typeof took === "number"
                    ? text().duration(took)
                    : null}
              </span>
            </li>
          );
        })}
      </ol>

      {!!printMinutes && <p className="text-xs text-muted-foreground">{text().printAfter(t.printer.workbench.task.minutesShort(printMinutes))}</p>}
      {prep?.inferred && <p className="text-xs text-pretty text-muted-foreground">{text().inferred}</p>}
    </div>
  );
}
