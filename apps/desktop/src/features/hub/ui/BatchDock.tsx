import { BookmarkPlus, Layers, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { primaryBtn } from "../../printer/workbench/pillStyles";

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
          className="glass-dense fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2.5 rounded-full py-2 pr-2 pl-5"
        >
          <span className="text-sm font-semibold tabular-nums">{t.hub.batch.selected(count)}</span>
          <Button size="sm" className={primaryBtn} disabled={busy} onClick={onImportArrange}>
            <Layers className="size-4" />
            <span className="truncate">{t.hub.batch.importArrange}</span>
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={onAddQueue}>
            <BookmarkPlus className="size-4" />
            <span className="truncate">{t.hub.batch.addToQueue}</span>
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={t.hub.batch.clear} onClick={onClear}>
            <X />
          </Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
