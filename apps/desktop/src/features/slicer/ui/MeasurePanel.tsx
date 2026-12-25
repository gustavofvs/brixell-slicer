import { Ruler } from "@/components/icons";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatMm } from "@/lib/format";
import { distance, type MeasurePoint } from "../measure";

/** The measure tool (U), as in Orca: two clicks on the parts give the distance, and how much of it runs along each axis. */
export function MeasurePanel({ points, onClear }: { points: MeasurePoint[]; onClear: () => void }) {
  const [a, b] = points;
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={t.measure.title}
      aria-live="polite"
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-64 flex-col gap-3 rounded-3xl p-3.5"
    >
      <div className="flex items-center gap-2">
        <Ruler className="size-4 text-muted-foreground" />
        <p className="flex-1 text-sm font-semibold">{t.measure.title}</p>
        {points.length > 0 && (
          <Button variant="ghost" size="xs" onClick={onClear}>
            {t.measure.clear}
          </Button>
        )}
      </div>
      {a && b ? (
        <>
          <div>
            <p className="text-xs text-muted-foreground">{t.measure.distance}</p>
            <p className="text-2xl font-semibold tabular-nums">{formatMm(distance(a, b))}</p>
          </div>
          <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
            {(["X", "Y", "Z"] as const).map((axis, i) => (
              <div key={axis} className="rounded-lg bg-foreground/5 px-2 py-1.5">
                <dt className="text-muted-foreground">Δ{axis}</dt>
                <dd className="font-medium">{formatMm(Math.abs(b[i]! - a[i]!))}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">{t.measure.again}</p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t.measure.pick(points.length)}</p>
      )}
    </motion.aside>
  );
}
