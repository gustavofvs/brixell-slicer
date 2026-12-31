import { Check } from "@/components/icons";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { PREP_STAGES, type PrepView } from "../prepStages";

const text = () => t.printer.prep;

/** When the part starts, or at least when this step ends. Null while there is nothing to base it on. */
export function prepTimeLeft(prep: PrepView | null): string | null {
  if (prep?.totalLeft != null) return text().startsIn(text().duration(prep.totalLeft));
  if (prep?.stageLeft != null) return text().stageLeft(text().duration(prep.stageLeft));
  return null;
}

/** Steps before the first layer: which one runs now, what it is for and how long is left. Side by side where they fit. */
export function PrepSteps({ prep, printMinutes }: { prep: PrepView | null; printMinutes: number | null }) {
  const stage = prep?.stage ?? null;
  const current = stage ? PREP_STAGES.indexOf(stage) : -1;

  return (
    <div className="@container">
      <div className="flex flex-col gap-4">
        <div role="status">
          <p className="text-xl leading-tight font-medium tracking-[-0.03em] text-balance">{stage ? text().now[stage] : text().unknown}</p>
          <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{stage ? text().why[stage] : text().unknownWhy}</p>
        </div>

        <ol className="flex flex-col gap-2.5 @md:grid @md:grid-cols-5 @md:gap-3">
          {PREP_STAGES.map((s, i) => {
            const on = i === current;
            // Some steps go by between two readings: what comes before the current one is done all the same.
            const over = i < current || (!!prep && s in prep.done);
            const took = prep?.done[s];
            return (
              <li
                key={s}
                aria-current={on ? "step" : undefined}
                className={cn("flex min-w-0 items-center gap-2.5 text-sm @md:flex-wrap @md:content-start @md:gap-x-2 @md:gap-y-1", !on && "text-muted-foreground")}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "hidden h-1 w-full rounded-full @md:mb-1.5 @md:block",
                    over ? "bg-success" : on ? "bg-primary motion-safe:animate-pulse" : "bg-foreground/10",
                  )}
                />
                <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center @md:hidden">
                  {over ? (
                    <Check className="size-4 text-success" />
                  ) : (
                    <span className={cn("rounded-full", on ? "size-2.5 bg-primary motion-safe:animate-pulse" : "size-1.5 bg-muted-foreground/50")} />
                  )}
                </span>
                <span className={cn("min-w-0 flex-1 @md:w-full @md:flex-none", on && "font-medium")}>{text().step[s]}</span>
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

        <div className="flex flex-col gap-1 text-xs text-pretty text-muted-foreground">
          <p className="text-sm text-foreground tabular-nums">{prepTimeLeft(prep) ?? text().noEstimate}</p>
          {!!printMinutes && <p>{text().printAfter(t.printer.workbench.task.minutesShort(printMinutes))}</p>}
          {prep?.inferred && <p>{text().inferred}</p>}
        </div>
      </div>
    </div>
  );
}
