import { memo, useEffect, useRef } from "react";
import { Check, Layers, Plus, X } from "@/components/icons";
import { useLens } from "@/components/glass/useLens";
import { toast } from "sonner";
import { confirm } from "@/components/ui/confirm";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { formatGrams } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DROP_ATTRIBUTE, useDropPlate } from "../dropPlate";
import { useSlicer } from "../SlicerContext";
import { projectTotals } from "../plateTotals";
import { allPlates, allSetups, allSlices } from "../state";
import { useShell } from "./ShellContext";

/**
 * The project's plates, bottom right of the plate view, as in Orca and
 * Anycubic Slicer Next: click one to edit it, + adds an empty one, × removes
 * the open one (undo brings it back). A part dragged on the plate can be
 * dropped here too, for the plates that are out of sight.
 */
export const PlateBar = memo(function PlateBar() {
  const { state, dispatch } = useSlicer();
  const shell = useShell();
  const totals = projectTotals(state);
  const plates = allPlates(state);
  const slices = allSlices(state);
  const setups = allSetups(state);
  const lens = useLens();
  const busy = slices.some((sl) => sl.status === "slicing");

  const drop = useDropPlate();
  const openRef = useRef<HTMLButtonElement>(null);
  // With more plates than fit, the open one is always in sight.
  useEffect(() => void openRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" }), [state.plate]);

  const removeOpen = async () => {
    const count = plates[state.plate]?.length ?? 0;
    if (count > 0) {
      const choice = await confirm({
        title: t.warnings.removePlateTitle(state.plate + 1),
        description: t.warnings.removePlateText(count),
        choices: [
          { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
          { id: "remove", label: t.warnings.removePlate, variant: "destructive" },
        ],
      });
      if (choice !== "remove") return;
    }
    dispatch({ type: "removePlate", index: state.plate });
    toast(t.plates.removed(state.plate + 1, count), { action: { label: t.toolbar.undo, onClick: () => dispatch({ type: "undo" }) } });
  };

  return (
    <nav
      ref={lens}
      aria-label={t.plates.label}
      className={cn(
        "glass pointer-events-auto absolute z-10 flex max-w-[50%] items-center gap-0.5 rounded-full p-1",
        state.view === "preview" ? "top-3 left-3" : "right-3 bottom-3",
      )}
    >
      <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto">
        {plates.map((objects, i) => {
          const open = i === state.plate;
          const sl = slices[i];
          const fresh = sl?.status === "done" && !sl.stale;
          return (
            <button
              key={i}
              ref={open ? openRef : undefined}
              type="button"
              {...{ [DROP_ATTRIBUTE]: i }}
              disabled={busy}
              aria-current={open ? "true" : undefined}
              onClick={() => dispatch({ type: "selectPlate", index: i })}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring",
                drop === i && "bg-primary/20 text-foreground ring-2 ring-primary ring-inset",
                open && (plates.length > 1 ? "bg-primary font-medium text-primary-foreground" : "bg-foreground font-medium text-background"),
                !open && "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {sl?.status === "slicing" ? (
                <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-current" />
              ) : (
                fresh && <Check aria-label={t.plates.slicedMark} className="size-3.5" />
              )}
              {t.plate.name(i + 1)}
              {setups[i] && (
                <span title={t.plateSetup.own} className={cn("size-1.5 rounded-full", open ? "bg-primary-foreground" : "bg-primary dark:bg-ring")}>
                  <span className="sr-only">{t.plateSetup.own}</span>
                </span>
              )}
              <span className={cn("rounded-full px-1.5 text-2xs tabular-nums", open ? "bg-primary-foreground/25" : "bg-muted")}>{objects.length}</span>
            </button>
          );
        })}
      </div>
      {totals.rows.length > 1 && totals.complete ? (
        <Hint label={t.plates.total.see}>
          <button
            type="button"
            onClick={() => shell.setTotals(true)}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap tabular-nums outline-none transition-colors duration-150 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="text-muted-foreground">{t.plates.total.label}</span>
            <span className="font-medium">{formatGrams(totals.grams)}</span>
          </button>
        </Hint>
      ) : plates.length > 1 && (
        <Hint label={t.plates.sliceAll}>
          <button
            type="button"
            aria-label={t.plates.sliceAll}
            disabled={busy || plates.every((p) => p.length === 0)}
            onClick={shell.sliceAll}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40 [&_svg]:size-4"
          >
            <Layers />
          </button>
        </Hint>
      )}
      {(plates.length > 1 || state.objects.length > 0) && !busy && (
        <Hint label={t.plates.remove(state.plate + 1)}>
          <button
            type="button"
            aria-label={t.plates.remove(state.plate + 1)}
            onClick={removeOpen}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-4"
          >
            <X />
          </button>
        </Hint>
      )}
      <Hint label={t.plates.add}>
        <button
          type="button"
          aria-label={t.plates.add}
          {...{ [DROP_ATTRIBUTE]: plates.length }}
          onClick={() => dispatch({ type: "addPlate" })}
          className={cn(drop === plates.length && "bg-primary/20 text-foreground ring-2 ring-primary ring-inset", "flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-4")}
        >
          <Plus />
        </button>
      </Hint>
    </nav>
  );
});
