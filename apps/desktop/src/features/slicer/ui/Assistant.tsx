import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatMoney } from "@/lib/format";
import { checkFit } from "../geometry";
import { useSlicer } from "../SlicerContext";
import { BrixFace } from "./Brix";

/** Picks the tip that fits what the user is doing right now. */
function useTip(): string {
  const { state } = useSlicer();
  const tips = t.assistant.tips;
  if (state.view === "home") return tips.home;
  if (!state.setup) return tips.noSetup;
  const s = state.slice;
  if (s.status === "slicing") return tips.slicing;
  if (s.status === "error") return tips.error;
  if (s.status === "done" && s.stale) return tips.stale;
  if (s.status === "done" && state.view === "preview")
    return tips.done(formatDuration(s.result.summary.printSeconds), formatMoney(s.result.cost.total));
  if (state.objects.length === 0) return tips.empty;
  const selected = state.objects.find((o) => o.id === state.selectedId);
  if (selected) {
    const { bedSize, maxHeight } = state.setup.machine;
    if (checkFit(selected.placement, selected.footprint, bedSize, maxHeight)) return tips.problem;
    if (selected.report.openEdges > 0) return tips.mesh;
    return tips.selected;
  }
  return tips.ready;
}

export function Assistant({ className = "bottom-4 left-4" }: { className?: string }) {
  const { state } = useSlicer();
  const tip = useTip();
  const [open, setOpen] = useState(true);
  const busy = state.slice.status === "slicing";

  return (
    <div className={`pointer-events-none absolute z-20 flex items-end gap-2 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? t.assistant.hide : t.assistant.show}
        aria-expanded={open}
        className="pointer-events-auto shrink-0 animate-bob rounded-2xl drop-shadow-[0_6px_14px_color-mix(in_srgb,var(--primary)_35%,transparent)] transition-transform duration-150 hover:scale-105 focus-visible:outline-2 focus-visible:outline-ring active:scale-95"
      >
        <BrixFace size={44} busy={busy} />
      </button>
      <AnimatePresence mode="popLayout">
        {open && (
          <motion.div
            key={tip}
            role="status"
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
            className="glass pointer-events-auto mb-2 max-w-64 origin-bottom-left rounded-2xl rounded-bl-md px-3 py-2 text-xs leading-snug"
          >
            <span className="mb-0.5 block text-2xs font-semibold text-primary">{t.assistant.name}</span>
            {tip}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
