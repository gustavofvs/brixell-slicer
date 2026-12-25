import { CircleCheck, Info } from "@/components/icons";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { blockReason, filamentsUsed, type BlockReason } from "../colorChanges";
import { useSlicer } from "../SlicerContext";
import { effectiveValues, type SlicerState } from "../state";

const SETTING = "brixell_color_blocks";
/** Room for the nozzle between parts, with some to spare for a brim. */
const SPREAD_MM = 8;

type Outcome = { kind: "used"; changes: number } | { kind: "notUsed"; why: BlockReason } | { kind: "nextSlice" };

/** What the setting did with the plate, as the engine told, or what is already sure before slicing. */
function outcome(state: SlicerState): Outcome | null {
  const parts = state.objects.filter((o) => o.printable !== false).length;
  if (parts === 0) return null;
  if (state.slice.status === "done" && !state.slice.stale) {
    const { colorBlocks, filamentChanges } = state.slice.result.summary;
    if (colorBlocks === "used") return { kind: "used", changes: filamentChanges };
    const why = blockReason(colorBlocks);
    // Painted all over in another color, a part still prints in one.
    if (why === "single" && filamentsUsed(state.slice.result.summary) < 2) return { kind: "notUsed", why: "one color" };
    if (why) return { kind: "notUsed", why };
  }
  return parts === 1 ? { kind: "notUsed", why: "single" } : { kind: "nextSlice" };
}

/** Parts of different colors grow in turns, a few layers each, to change filament less. */
export function ColorBlocksToggle() {
  const { state, dispatch, actions } = useSlicer();
  const id = useId();
  const on = effectiveValues(state)[SETTING] === true;
  const result = on ? outcome(state) : null;
  const c = t.colorBlocks;

  const spread = () => {
    actions.arrangeAll(SPREAD_MM);
    void actions.slice();
  };

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium">
            {c.toggle}
          </label>
          <p id={`${id}-hint`} className="text-xs leading-snug text-pretty text-muted-foreground">
            {c.hint}
          </p>
        </div>
        <Switch id={id} aria-describedby={`${id}-hint`} checked={on} onCheckedChange={(v) => dispatch({ type: "setOverride", id: SETTING, value: v })} />
      </div>
      {result && (
        <div
          role="status"
          className={cn("mt-2 flex items-start gap-2 rounded-xl px-2.5 py-2 text-xs text-pretty", result.kind === "used" ? "bg-success/10" : "bg-foreground/[0.045]")}
        >
          {result.kind === "used" ? (
            <CircleCheck aria-hidden="true" className="mt-px size-3.5 shrink-0 text-success" />
          ) : (
            <Info aria-hidden="true" className="mt-px size-3.5 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0">
            {result.kind === "used" && c.used(result.changes)}
            {result.kind === "nextSlice" && c.nextSlice}
            {result.kind === "notUsed" && (
              <>
                <span className="font-medium">{c.notUsed}</span> {c.why[result.why]}
                {result.why === "near" && (
                  <Button variant="secondary" size="xs" className="mt-1.5 flex rounded-full" onClick={spread}>
                    {c.spread}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Each new color starts on a small Brix, lighter than the prime tower and worth keeping. */
export function BrixTowerToggle() {
  const { state, dispatch } = useSlicer();
  const id = useId();
  return (
    <div className="mt-3 flex items-start justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {t.brixTower.toggle}
        </label>
        <p id={`${id}-hint`} className="text-xs leading-snug text-pretty text-muted-foreground">
          {t.brixTower.hint}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-hint`}
        checked={effectiveValues(state).brixell_prime_in === "brix"}
        onCheckedChange={(on) => dispatch({ type: "setOverride", id: "brixell_prime_in", value: on ? "brix" : "tower" })}
      />
    </div>
  );
}
