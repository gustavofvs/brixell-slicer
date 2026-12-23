import { Paintbrush } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { isEmptyPaint, type ObjectPaint, type PaintMode } from "../paint";
import { PAINT_COLORS } from "../viewport/colors";
import { NumberField } from "./NumberField";

const MARKS = ["supportEnforce", "supportBlock", "seamEnforce", "seamBlock"] as const;

interface Props {
  mode: PaintMode;
  onMode: (mode: PaintMode) => void;
  radius: number;
  onRadius: (r: number) => void;
  slotColors: string[];
  /** Paint of the selected part, if one is selected. */
  paint: ObjectPaint | undefined;
  onClear: (() => void) | null;
}

/** The paint tool (P), as Orca splits it: support, seam and colour brushes on the part's triangles. */
export function PaintPanel({ mode, onMode, radius, onRadius, slotColors, paint, onClear }: Props) {
  const key = typeof mode === "object" ? "color" : mode;
  const painted = paint
    ? paint.supportEnforce.length +
      paint.supportBlock.length +
      paint.seamEnforce.length +
      paint.seamBlock.length +
      paint.colors.length +
      Object.values(paint.fine ?? {}).reduce((n, byTri) => n + Object.keys(byTri).length, 0)
    : 0;
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={t.paint.title}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-72 flex-col gap-3 rounded-3xl p-3.5"
    >
      <div className="flex items-center gap-2">
        <Paintbrush className="size-4 text-muted-foreground" />
        <p className="flex-1 text-sm font-semibold">{t.paint.title}</p>
      </div>

      <div role="radiogroup" aria-label={t.paint.title} className="grid grid-cols-2 gap-1.5">
        {MARKS.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => onMode(m)}
            className={cn(
              "flex items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent/60",
              mode === m && "border-foreground/20 bg-accent/90 font-medium text-foreground dark:border-edge dark:bg-white/[0.08]",
            )}
          >
            <span className="size-3 shrink-0 rounded-full" style={{ background: PAINT_COLORS[m] }} />
            {t.paint.modes[m]}
          </button>
        ))}
      </div>

      {slotColors.length > 1 && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">{t.paint.modes.color}</p>
          <div role="radiogroup" aria-label={t.paint.modes.color} className="flex flex-wrap gap-1.5">
            {slotColors.map((c, i) => {
              const on = typeof mode === "object" && mode.color === i + 1;
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={t.paint.slot(i + 1)}
                  title={t.paint.slot(i + 1)}
                  onClick={() => onMode({ color: i + 1 })}
                  className={cn("flex size-8 items-center justify-center rounded-lg text-[11px] font-semibold ring-1 ring-border", on && "ring-2 ring-foreground ring-offset-1 ring-offset-background")}
                  style={{ background: c, color: luminance(c) > 0.55 ? "#111" : "#fff" }}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground">{t.paint.explain[key]}</p>

      <NumberField label={t.paint.radius} value={radius} min={0.5} max={50} step={0.5} unit="mm" onCommit={onRadius} />

      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p>{paint ? t.paint.count(painted) : t.paint.pick}</p>
        <p>{t.paint.erase}</p>
      </div>

      {onClear && !isEmptyPaint(paint) && (
        <Button variant="ghost" size="xs" className="self-start" onClick={onClear}>
          {t.paint.clear}
        </Button>
      )}
    </motion.aside>
  );
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1, 7), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}
