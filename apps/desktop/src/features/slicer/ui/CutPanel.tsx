import { motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { formatMm } from "@/lib/format";
import { asAppError } from "../api";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import type { CutConnectors } from "../types";
import { NumberField } from "./NumberField";

/** Keeps the plane off the very top and bottom, where one half would be paper thin. */
const MARGIN = 0.2;

const NO_TILT: [number, number] = [0, 0];

/**
 * The cut tool (C), as in Orca and Anycubic Slicer Next: pick a height (and a
 * tilt), see the plane on the part, cut. Each half can land on its cut face,
 * and connectors line the halves up when glued back.
 */
export function CutPanel({
  object,
  height,
  tilt = NO_TILT,
  onPlane,
}: {
  object: PlateObject;
  height: number;
  tilt?: [number, number];
  onPlane: (h: number, tilt: [number, number]) => void;
}) {
  const { actions } = useSlicer();
  const top = object.footprint.height;
  const [upperOnCut, setUpperOnCut] = useState(true);
  const [lowerOnCut, setLowerOnCut] = useState(false);
  const [kind, setKind] = useState<"none" | CutConnectors["kind"]>("none");
  const [connectors, setConnectors] = useState<Omit<CutConnectors, "kind">>({ count: 2, diameter: 5, depth: 5, tolerance: 0.2 });
  const [busy, setBusy] = useState(false);
  const clamp = (h: number) => Math.min(top - MARGIN, Math.max(MARGIN, h));
  const put = (patch: Partial<Omit<CutConnectors, "kind">>) => setConnectors((c) => ({ ...c, ...patch }));

  const run = async () => {
    setBusy(true);
    try {
      await actions.cut(object.id, {
        z: clamp(height),
        tiltX: tilt[0],
        tiltY: tilt[1],
        upperOnCut,
        lowerOnCut,
        connectors: kind === "none" ? null : { kind, ...connectors },
      });
      toast.success(t.cut.done(object.name));
    } catch (err) {
      const e = asAppError(err);
      toast.error(t.cut.failed, { description: e.code === "connectorsDontFit" ? t.cut.connectorsDontFit : e.detail });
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
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex max-h-[calc(100%-5rem)] w-72 flex-col gap-4 overflow-y-auto rounded-3xl p-3.5"
      onKeyDown={(e) => {
        // In a field Enter applies the number, and on a button it presses it.
        const on = (e.target as HTMLElement).tagName;
        if (e.key === "Enter" && !busy && on !== "INPUT" && on !== "BUTTON") void run();
      }}
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={object.name}>
          {t.cut.title}: {object.name}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">{t.cut.hint}</p>
      <div className="flex flex-col gap-2">
        <NumberField label={t.cut.height} unit="mm" digits={1} min={MARGIN} max={top - MARGIN} value={height} onCommit={(h) => onPlane(clamp(h), tilt)} />
        <Slider min={MARGIN} max={top - MARGIN} step={0.1} value={[clamp(height)]} onValueChange={([v]) => onPlane(v ?? height, tilt)} aria-label={t.cut.height} />
        <p className="text-2xs text-muted-foreground tabular-nums">{t.cut.parts(formatMm(clamp(height)), formatMm(top - clamp(height)))}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumberField label={t.cut.tiltX} unit="°" digits={0} min={-80} max={80} value={tilt[0]} onCommit={(v) => onPlane(height, [v, tilt[1]])} />
        <NumberField label={t.cut.tiltY} unit="°" digits={0} min={-80} max={80} value={tilt[1]} onCommit={(v) => onPlane(height, [tilt[0], v])} />
        <p className="col-span-2 text-2xs text-muted-foreground">{t.cut.tiltHint}</p>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          {t.cut.flip}
          <span className="block text-xs text-muted-foreground">{t.cut.flipHint}</span>
        </span>
        <Switch checked={upperOnCut} onCheckedChange={setUpperOnCut} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          {t.cut.flipLower}
          <span className="block text-xs text-muted-foreground">{t.cut.flipLowerHint}</span>
        </span>
        <Switch checked={lowerOnCut} onCheckedChange={setLowerOnCut} />
      </label>

      <div className="flex flex-col gap-2">
        <p className="text-sm">{t.cut.connectors}</p>
        <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
          <SelectTrigger aria-label={t.cut.connectors}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["none", "plug", "dowel"] as const).map((k) => (
              <SelectItem key={k} value={k}>
                {t.cut.connectorKinds[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-2xs text-muted-foreground">{t.cut.connectorHints[kind]}</p>
        {kind !== "none" && (
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t.cut.count} digits={0} min={1} max={12} value={connectors.count} onCommit={(v) => put({ count: Math.round(v) })} />
            <NumberField label={t.cut.diameter} unit="mm" digits={1} min={1} max={50} step={0.5} value={connectors.diameter} onCommit={(v) => put({ diameter: v })} />
            <NumberField label={t.cut.depth} unit="mm" digits={1} min={1} max={50} step={0.5} value={connectors.depth} onCommit={(v) => put({ depth: v })} />
            <NumberField label={t.cut.tolerance} unit="mm" digits={2} min={0} max={1} step={0.05} value={connectors.tolerance} onCommit={(v) => put({ tolerance: v })} />
          </div>
        )}
      </div>

      <Button onClick={() => void run()} disabled={busy || top <= MARGIN * 2}>
        {t.cut.run}
      </Button>
    </motion.aside>
  );
}

/** The knife is out and no part is chosen yet: without this, picking the tool looked as if it did nothing. */
export function CutPick() {
  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={t.cut.title}
      aria-live="polite"
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex w-64 flex-col gap-3 rounded-3xl p-3.5"
    >
      <p className="text-sm font-semibold">{t.cut.title}</p>
      <p className="text-xs text-muted-foreground">{t.paint.pick}</p>
    </motion.aside>
  );
}
