import { Box, Trash2, TriangleAlert } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { checkFit } from "../../geometry";
import { useSlicer } from "../../SlicerContext";
import { Section } from "./Section";

export function ObjectsSection() {
  const { state, dispatch, actions } = useSlicer();
  const bed = state.setup?.machine.bedSize ?? [0, 0];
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
              const meshIssue = o.report.openEdges > 0 || o.report.nonManifoldEdges > 0;
              const selected = state.selection.includes(o.id);
              return (
                <motion.li
                  key={o.id}
                  layout="position"
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -6, transition: { duration: 0.1 } }}
                  transition={{ duration: 0.16 }}
                  className="group flex items-center gap-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={(e) => dispatch({ type: "select", id: o.id, additive: e.shiftKey || e.metaKey || e.ctrlKey })}
                    className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left outline-none transition-colors duration-100 hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-primary/12 aria-pressed:text-foreground"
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
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </Section>
  );
}
