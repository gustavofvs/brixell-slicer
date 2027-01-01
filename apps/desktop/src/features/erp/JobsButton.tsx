import { ArrowDownToLine } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useSlicer } from "../slicer/SlicerContext";
import { useShell } from "../slicer/ui/ShellContext";
import { isOver, useErp } from "./api";
import { needsPerson } from "./rules";
import { useMinute } from "./useMinute";

/** The way to the jobs, in the title bar, only for who has an ERP. */
export function JobsButton({ tight }: { tight: boolean }) {
  const { view, jobs } = useErp();
  const { state, dispatch } = useSlicer();
  const shell = useShell();
  const now = useMinute();
  const waiting = jobs.filter((j) => needsPerson(j, view, now)).length;
  if (!view?.on && jobs.every((j) => isOver(j.state))) return null;
  // In a small window it gives its room to slicing and sending, unless someone waits.
  if (tight && waiting === 0) return null;
  const here = state.view === "jobs";
  return (
    <Hint label={waiting > 0 ? t.erp.open(waiting) : t.erp.title}>
      <Button
        variant="ghost"
        size="sm"
        aria-label={waiting > 0 ? t.erp.open(waiting) : t.erp.title}
        aria-current={here ? "page" : undefined}
        className={cn("h-8.5 min-w-8.5 rounded-full bg-transparent px-2 hover:bg-accent/70", here && "bg-accent text-foreground")}
        onPointerEnter={() => shell.prefetchView("jobs")}
        onClick={() => dispatch({ type: "setView", view: "jobs" })}
      >
        <ArrowDownToLine />
        {waiting > 0 && <span className="font-num grid h-4.5 min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums">{waiting}</span>}
      </Button>
    </Hint>
  );
}
