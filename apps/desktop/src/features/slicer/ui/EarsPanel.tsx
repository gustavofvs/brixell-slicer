import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { t } from "@/i18n";
import { formatMm } from "@/lib/format";
import { EAR_RADIUS } from "../ears/ears";
import type { EarsTool } from "../ears/useEars";

/** The brim ears tool (E): discs on the first layer that hold the corners down. Without a part (`tool` null) it asks for one. */
export function EarsPanel({ tool }: { tool: EarsTool | null }) {
  const p = t.ears;
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={p.title}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-64 flex-col gap-3 rounded-3xl p-3.5"
    >
      <div className="flex items-center gap-2">
        <p className="flex-1 text-sm font-semibold">{p.title}</p>
        {tool && tool.ears.length > 0 && (
          <Button variant="ghost" size="xs" onClick={tool.clear}>
            {p.clear}
          </Button>
        )}
      </div>
      {tool ? (
        <>
          <p className="text-xs text-muted-foreground">{p.explain}</p>
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between text-xs">
              <span>{p.size}</span>
              <span className="text-muted-foreground tabular-nums">{formatMm(tool.radius * 2)}</span>
            </div>
            <Slider
              thumbLabel={p.size}
              min={EAR_RADIUS.min * 2}
              max={EAR_RADIUS.max * 2}
              step={1}
              value={[tool.radius * 2]}
              onValueChange={([v]) => tool.setRadius(v! / 2)}
            />
          </div>
          <Button size="sm" disabled={tool.corners === 0} onClick={tool.toCorners}>
            {p.toCorners}
          </Button>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {tool.ears.length > 0 ? p.count(tool.ears.length) : tool.corners === 0 ? p.round : p.pick}
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t.paint.pick}</p>
      )}
    </motion.aside>
  );
}
