import { ArrowRight, Hand, LayoutGrid, TriangleAlert } from "@/components/icons";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatDuration, formatSpan } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useSlicer } from "../SlicerContext";
import { colorsOf } from "../state";
import { firstSlot, handSeconds, hasEarlySwap, oneByOnePlan, swapLoad } from "../swaps";
import type { SliceResult } from "../types";

/** Rows shown; a plate that swaps on every layer has hundreds. */
const ROWS = 30;

const TONE = {
  none: "text-muted-foreground",
  few: "text-success",
  many: "text-warning",
  tooMany: "text-destructive",
} as const;

/** How many times the print will stop for a spool, when, and how to make it stop less. */
export function SwapPanel({ result, onLayer }: { result: SliceResult; onLayer: (layer: number) => void }) {
  const { state, actions } = useSlicer();
  const [working, setWorking] = useState(false);
  const m = t.manualSwap;
  const swaps = result.summary.swaps ?? [];
  const load = swapLoad(swaps.length);
  const start = firstSlot(result.summary);
  const slotName = (n: number) => m.slot(n, (state.slots[n - 1]?.filament ?? "").replace(/ @.*$/, ""));
  const machine = state.setup?.machine;
  const colors = colorsOf(state.slice);
  const plan = useMemo(
    () => (machine && swaps.length > 0 ? oneByOnePlan(state.objects, colors, swaps.length, machine) : null),
    [machine, state.objects, colors, swaps.length],
  );

  const printOneByOne = async () => {
    if (!plan) return;
    setWorking(true);
    if (!(await actions.printOneByOne(plan.places))) toast.error(m.oneByOneFailed, { description: m.oneByOneFailedHint });
    setWorking(false);
  };

  return (
    <section aria-label={m.list} className="glass pointer-events-auto flex min-h-40 flex-[0_1_auto] flex-col overflow-hidden rounded-2xl">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Hand aria-hidden="true" className={cn("size-4 shrink-0", TONE[load])} />
        <h2 className="text-sm font-semibold tabular-nums">{m.title(swaps.length)}</h2>
      </header>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto px-3 py-2.5 text-xs">
        <p className={cn("text-pretty", load === "tooMany" ? "font-medium text-destructive" : "text-muted-foreground")}>
          {load === "none" ? m.none : m.verdict[load]}
        </p>

        <p className="flex items-center gap-1.5">
          <span className="text-muted-foreground">{m.startWith}</span>
          <Dot color={state.slots[start - 1]?.color} />
          <span className="truncate font-medium">{slotName(start)}</span>
        </p>

        {plan && (
          <Button
            variant="secondary"
            size="sm"
            className="h-auto min-h-8 w-full justify-start py-1.5 text-left text-xs whitespace-normal"
            disabled={working}
            onClick={() => void printOneByOne()}
          >
            <LayoutGrid />
            <span>
              {m.oneByOne(plan.swaps)}
              {plan.places.length > 0 && <span className="block font-normal text-muted-foreground">{m.oneByOneSpreads}</span>}
            </span>
          </Button>
        )}
        {!plan && (load === "many" || load === "tooMany") && <p className="text-pretty text-muted-foreground">{m.byHeight}</p>}

        {hasEarlySwap(swaps) && (
          <p className="flex gap-1.5 text-pretty">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
            {m.earlyLayers}
          </p>
        )}

        {swaps.length > 0 && (
          <>
            <ol className="-mx-1.5 flex flex-col">
              {swaps.slice(0, ROWS).map((s, i) => (
                <li key={i}>
                  <button
                    type="button"
                    aria-label={m.row(i + 1, s.from, s.to, s.layer + 1)}
                    onClick={() => onLayer(s.layer)}
                    className="flex h-7 w-full items-center gap-1.5 rounded-lg px-1.5 text-left tabular-nums outline-none transition-colors duration-100 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Dot color={state.slots[s.from - 1]?.color} />
                    <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" />
                    <Dot color={state.slots[s.to - 1]?.color} />
                    <span className="flex-1">{m.layer(s.layer + 1)}</span>
                    <span className="text-muted-foreground">{s.seconds > 0 ? m.after(formatSpan(s.seconds)) : m.atStart}</span>
                  </button>
                </li>
              ))}
            </ol>
            {swaps.length > ROWS && <p className="text-muted-foreground">{m.more(swaps.length - ROWS)}</p>}
            <p className="text-pretty text-muted-foreground">{m.yourTime(formatDuration(handSeconds(swaps.length)))}</p>
          </>
        )}
      </div>
    </section>
  );
}

function Dot({ color }: { color: string | undefined }) {
  return <span aria-hidden="true" className="size-3 shrink-0 rounded-full ring-1 ring-border-strong" style={{ background: color }} />;
}
