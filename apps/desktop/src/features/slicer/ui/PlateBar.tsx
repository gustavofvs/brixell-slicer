import { memo, useEffect, useRef, useState } from "react";
import { Check, Layers, Pencil, Plus, X } from "@/components/icons";
import { useLens } from "@/components/glass/useLens";
import { toast } from "sonner";
import { confirm } from "@/components/ui/confirm";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { formatGrams } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DROP_ATTRIBUTE, useDropPlate } from "../dropPlate";
import { useSlicer } from "../SlicerContext";
import { MAX_PLATE_NAME, plateRef, plateTitle } from "../plateNames";
import { projectTotals } from "../plateTotals";
import { allPlates, allSetups, allSlices } from "../state";
import { useShell } from "./ShellContext";

/**
 * The project's plates, bottom right of the plate view, as in Orca and
 * Anycubic Slicer Next: click one to edit it, + adds an empty one, × removes
 * the open one (undo brings it back), a double click or the pencil renames. A part dragged on the plate can be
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

  const [renaming, setRenaming] = useState<number | null>(null);
  const names = state.plateNames;
  const rename = (index: number, name: string) => {
    setRenaming(null);
    dispatch({ type: "renamePlate", index, name });
  };

  const removeOpen = async () => {
    const count = plates[state.plate]?.length ?? 0;
    if (count > 0) {
      const choice = await confirm({
        title: t.warnings.removePlateTitle(plateRef(names, state.plate)),
        description: t.warnings.removePlateText(count),
        choices: [
          { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
          { id: "remove", label: t.warnings.removePlate, variant: "destructive" },
        ],
      });
      if (choice !== "remove") return;
    }
    dispatch({ type: "removePlate", index: state.plate });
    toast(t.plates.removed(plateRef(names, state.plate), count), { action: { label: t.toolbar.undo, onClick: () => dispatch({ type: "undo" }) } });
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
          if (renaming === i) return <NameField key={i} name={plateTitle(names, i)} onDone={(name) => rename(i, name)} onCancel={() => setRenaming(null)} />;
          return (
            <button
              key={i}
              ref={open ? openRef : undefined}
              type="button"
              {...{ [DROP_ATTRIBUTE]: i }}
              disabled={busy}
              aria-current={open ? "true" : undefined}
              onClick={() => dispatch({ type: "selectPlate", index: i })}
              onDoubleClick={() => setRenaming(i)}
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
              <span className="max-w-40 truncate" title={names[i] || undefined}>{plateTitle(names, i)}</span>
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
      {!busy && (
        <Hint label={t.plates.rename}>
          <button
            type="button"
            aria-label={t.plates.rename}
            onClick={() => setRenaming(state.plate)}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-4"
          >
            <Pencil />
          </button>
        </Hint>
      )}
      {(plates.length > 1 || state.objects.length > 0) && !busy && (
        <Hint label={t.plates.remove(plateRef(names, state.plate))}>
          <button
            type="button"
            aria-label={t.plates.remove(plateRef(names, state.plate))}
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

/** The plate's button while its name is typed: Enter or a click outside keeps it, Escape gives up. */
function NameField({ name, onDone, onCancel }: { name: string; onDone: (name: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(name);
  const given = useRef(false);
  const end = (then: () => void) => {
    if (given.current) return;
    given.current = true;
    then();
  };
  return (
    <input
      autoFocus
      aria-label={t.plates.nameLabel}
      value={text}
      maxLength={MAX_PLATE_NAME}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => end(() => onDone(text))}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Enter also confirms a word in Japanese and Chinese keyboards.
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") end(() => onDone(text));
        if (e.key === "Escape") end(onCancel);
      }}
      className="h-8 w-40 shrink-0 rounded-full bg-background px-3 text-sm outline-2 -outline-offset-2 outline-ring"
    />
  );
}
