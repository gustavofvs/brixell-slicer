import { Box, Layers, SlidersHorizontal, Trash2, TriangleAlert, Waves } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { bedOf, checkFit } from "../../geometry";
import { useSlicer } from "../../SlicerContext";
import { VOLUME_COLORS } from "../../volumes";
import type { ExtrasTarget } from "../ObjectExtras";
import { Section } from "./Section";

const CHIP =
  "flex h-6 items-center gap-1 rounded-full bg-muted px-2 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

export function ObjectsSection({
  onExtras,
  onMenu,
}: {
  onExtras: (target: ExtrasTarget) => void;
  /** Right click on a part: the same menu it has on the plate. */
  onMenu: (id: number, x: number, y: number) => void;
}) {
  const { state, dispatch, actions } = useSlicer();
  const bed = state.setup ? bedOf(state.setup.machine) : ([0, 0] as [number, number]);
  const maxHeight = state.setup?.machine.maxHeight ?? 0;
  const group = (o: { id: number; instanceOf?: number }) => o.instanceOf ?? o.id;
  const copies = (o: { id: number; instanceOf?: number }) => state.objects.filter((x) => group(x) === group(o)).length;
  /** The count goes on the first row of a group only, so ten copies don't all say ×10. */
  const leads = (o: { id: number; instanceOf?: number }) => state.objects.find((x) => group(x) === group(o))?.id === o.id;

  return (
    <Section
      title={t.sidebar.objects}
      icon={Box}
      aside={<span className="rounded-full bg-muted px-2 text-xs text-muted-foreground tabular-nums">{state.objects.length}</span>}
    >
      {state.objects.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t.sidebar.noObjects}</p>
      ) : (
        <ul className="-mx-1 flex flex-col gap-0.5">
          <AnimatePresence initial={false}>
            {state.objects.map((o) => {
              const problem = checkFit(o.placement, o.footprint, bed, maxHeight);
              const meshIssue = !o.report.isWatertight;
              const selected = state.selection.includes(o.id);
              return (
                <motion.li
                  key={o.id}
                  layout="position"
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -6, transition: { duration: 0.1 } }}
                  transition={{ duration: 0.16 }}
                  className="group flex flex-wrap items-center gap-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={(e) => dispatch({ type: "select", id: o.id, additive: e.shiftKey || e.metaKey || e.ctrlKey })}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!selected) dispatch({ type: "select", id: o.id });
                      onMenu(o.id, e.clientX, e.clientY);
                    }}
                    className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left outline-none transition-colors duration-100 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent/90 aria-pressed:text-foreground dark:aria-pressed:bg-white/[0.08]"
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full ring-1 ring-border-strong"
                      style={{ background: state.slots[o.filament - 1]?.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    {leads(o) && copies(o) > 1 && (
                      <span aria-label={t.toolbar.instances(copies(o))} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        ×{copies(o)}
                      </span>
                    )}
                    {(problem || meshIssue) && (
                      <span
                        role="img"
                        aria-label={problem === "outsideBed" ? t.object.outsideBed : problem === "tooTall" ? t.object.tooTall : t.object.meshProblems}
                        className={problem ? "text-destructive" : "text-warning"}
                      >
                        <TriangleAlert className="size-3.5" />
                      </span>
                    )}
                  </button>
                  <Hint label={t.toolbar.remove} keys="⌫">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`${t.toolbar.remove}: ${o.name}`}
                      onClick={() => actions.remove(o.id)}
                      className="opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                    >
                      <Trash2 />
                    </Button>
                  </Hint>
                  {(Object.keys(o.settings ?? {}).length > 0 || (o.ranges?.length ?? 0) > 0 || (o.volumes?.length ?? 0) > 0 || o.layerHeights) && (
                    <div className="flex w-full flex-wrap gap-1 pb-1 pl-7">
                      {Object.keys(o.settings ?? {}).length > 0 && (
                        <button type="button" onClick={() => onExtras({ id: o.id, tab: "settings" })} className={CHIP}>
                          <SlidersHorizontal className="size-3" />
                          {t.extras.ownSettings}
                        </button>
                      )}
                      {o.layerHeights && (
                        <button type="button" onClick={() => onExtras({ id: o.id, tab: "layers" })} className={CHIP}>
                          <Waves className="size-3" />
                          {t.layers.chip}
                        </button>
                      )}
                      {(o.ranges ?? []).map((r, i) => (
                        <button key={`r${i}`} type="button" onClick={() => onExtras({ id: o.id, tab: "ranges" })} className={CHIP}>
                          <Layers className="size-3" />
                          {t.extras.rangeLabel(r.from, r.to)}
                        </button>
                      ))}
                      {(o.volumes ?? []).map((v) => (
                        <button key={v.id} type="button" onClick={() => onExtras({ id: o.id, tab: "volumes" })} className={CHIP}>
                          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: VOLUME_COLORS[v.kind] }} />
                          {t.extras.kinds[v.kind]}
                        </button>
                      ))}
                    </div>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </Section>
  );
}
