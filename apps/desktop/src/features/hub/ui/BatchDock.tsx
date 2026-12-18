import { BookmarkPlus, Layers, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface BatchDockProps {
  count: number;
  busy: boolean;
  onImportArrange: () => void;
  onAddQueue: () => void;
  onClear: () => void;
}

export function BatchDock({ count, busy, onImportArrange, onAddQueue, onClear }: BatchDockProps) {
  const reduced = Boolean(useReducedMotion());

  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
          className="glass fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-2.5"
        >
          <span className="text-sm font-semibold tabular-nums">{t.hub.batch.selected(count)}</span>
          <Button size="sm" disabled={busy} onClick={onImportArrange}>
            <Layers className="size-4" />
            {t.hub.batch.importArrange}
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={onAddQueue}>
            <BookmarkPlus className="size-4" />
            {t.hub.batch.addToQueue}
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={t.hub.batch.clear} onClick={onClear}>
            <X />
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
