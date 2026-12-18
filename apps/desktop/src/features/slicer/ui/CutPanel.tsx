import { Scissors } from "lucide-react";
import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { formatMm } from "@/lib/format";
import { asAppError } from "../api";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import { NumberField } from "./NumberField";

/** Keeps the plane off the very top and bottom, where one half would be paper thin. */
const MARGIN = 0.2;

/**
 * The cut tool (C), as in Orca and Anycubic Slicer Next: pick a height, see
 * the plane on the part, cut. The top half can land on its cut face, which
 * prints without supports.
 */
export function CutPanel({ object, height, onHeight }: { object: PlateObject; height: number; onHeight: (h: number) => void }) {
  const { actions } = useSlicer();
  const top = object.footprint.height;
  const [flip, setFlip] = useState(true);
  const [busy, setBusy] = useState(false);
  const clamp = (h: number) => Math.min(top - MARGIN, Math.max(MARGIN, h));

  const run = async () => {
    setBusy(true);
    try {
      await actions.cut(object.id, clamp(height), flip);
      toast.success(t.cut.done(object.name));
    } catch (err) {
      toast.error(t.cut.failed, { description: asAppError(err).detail });
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={t.cut.title}
      className="glass pointer-events-auto absolute top-3 right-3 z-20 flex w-64 flex-col gap-4 rounded-2xl p-3.5"
      onKeyDown={(e) => {
        if (e.key === "Enter" && !busy) void run();
      }}
    >
      <div className="flex items-center gap-2">
        <Scissors className="size-4 text-muted-foreground" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={object.name}>
          {t.cut.title}: {object.name}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">{t.cut.hint}</p>
      <div className="flex flex-col gap-2">
        <NumberField label={t.cut.height} unit="mm" digits={1} min={MARGIN} max={top - MARGIN} value={height} onCommit={(h) => onHeight(clamp(h))} />
        <Slider min={MARGIN} max={top - MARGIN} step={0.1} value={[clamp(height)]} onValueChange={([v]) => onHeight(v ?? height)} aria-label={t.cut.height} />
        <p className="text-2xs text-muted-foreground tabular-nums">{t.cut.parts(formatMm(clamp(height)), formatMm(top - clamp(height)))}</p>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          {t.cut.flip}
          <span className="block text-xs text-muted-foreground">{t.cut.flipHint}</span>
        </span>
        <Switch checked={flip} onCheckedChange={setFlip} />
      </label>
      <Button onClick={() => void run()} disabled={busy || top <= MARGIN * 2}>
        <Scissors />
        {t.cut.run}
      </Button>
    </motion.aside>
  );
}
