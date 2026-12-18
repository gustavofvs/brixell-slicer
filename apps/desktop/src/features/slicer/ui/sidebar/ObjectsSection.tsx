import { AnimatePresence, motion } from "motion/react";
import { t } from "../../../../i18n/pt-BR";
import { checkFit } from "../../geometry";
import { useSlicer } from "../../SlicerContext";
import { AlertIcon, CubeIcon, TrashIcon } from "../icons";
import { Section } from "./Section";

export function ObjectsSection() {
  const { state, dispatch, actions } = useSlicer();
  const bed = state.setup?.machine.bedSize ?? [0, 0];
  const maxHeight = state.setup?.machine.maxHeight ?? 0;

  return (
    <Section
      title={t.sidebar.objects}
      icon={<CubeIcon size={16} />}
      aside={<span className="rounded-full bg-white/8 px-2 text-[11px] text-muted tabular-nums">{state.objects.length}</span>}
    >
      {state.objects.length === 0 ? (
        <p className="text-xs text-muted">{t.sidebar.noObjects}</p>
      ) : (
        <ul className="-mx-1 flex max-h-48 flex-col gap-0.5 overflow-auto">
          <AnimatePresence initial={false}>
            {state.objects.map((o) => {
              const problem = checkFit(o.placement, o.footprint, bed, maxHeight);
              const meshIssue = o.report.openEdges > 0 || o.report.nonManifoldEdges > 0;
              const selected = o.id === state.selectedId;
              return (
                <motion.li
                  key={o.id}
                  layout
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.18 }}
                  className="group flex items-center"
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => dispatch({ type: "select", id: o.id })}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-white/5 aria-pressed:bg-accent/18"
                  >
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full ring-1 ring-white/20"
                      style={{ background: state.slots[o.filament - 1]?.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    {(problem || meshIssue) && (
                      <span
                        title={problem === "outsideBed" ? t.object.outsideBed : problem === "tooTall" ? t.object.tooTall : t.object.meshProblems}
                        className={problem ? "text-danger" : "text-warn"}
                      >
                        <AlertIcon size={14} />
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`${t.toolbar.remove}: ${o.name}`}
                    onClick={() => actions.remove(o.id)}
                    className="rounded p-1 text-faint opacity-0 group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
                  >
                    <TrashIcon size={14} />
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </Section>
  );
}
