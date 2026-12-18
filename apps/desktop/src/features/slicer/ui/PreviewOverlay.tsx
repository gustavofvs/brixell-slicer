import { motion } from "motion/react";
import { useState } from "react";
import { t } from "../../../i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "../../../lib/format";
import { useSlicer } from "../SlicerContext";
import { FEATURES, type LayerPaths, type SliceResult } from "../types";
import { FEATURE_COLORS } from "../viewport/colors";
import { VerticalSlider } from "./VerticalSlider";

interface Props {
  layers: LayerPaths[];
  upTo: number;
  onUpTo: (layer: number) => void;
  colorBy: "feature" | "filament";
  onColorBy: (by: "feature" | "filament") => void;
  result: SliceResult;
}

/** Legend, layer slider and slice summary laid over the toolpath view. */
export function PreviewOverlay({ layers, upTo, onUpTo, colorBy, onColorBy, result }: Props) {
  const { state } = useSlicer();
  const total = layers.length;
  const current = Math.min(upTo, total - 1);
  const present = new Set<number>();
  const tools = new Set<number>();
  for (const l of layers) {
    for (const f of l.features) present.add(f);
    for (const f of l.tools) tools.add(f);
  }
  const slotColors = state.slots.map((s) => s.color);

  return (
    <>
      <motion.div
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 1, x: 0 }}
        className="glass pointer-events-auto absolute top-3 left-3 z-10 flex w-52 flex-col gap-2 rounded-2xl p-3 text-xs"
      >
        <div role="group" aria-label={t.preview.colorBy} className="flex rounded-lg bg-surface-sunken p-0.5">
          {(["feature", "filament"] as const).map((by) => (
            <button
              key={by}
              type="button"
              aria-pressed={colorBy === by}
              onClick={() => onColorBy(by)}
              className="relative flex-1 rounded-md px-1.5 py-1 text-muted aria-pressed:text-fg"
            >
              {colorBy === by && <motion.span layoutId="color-by" className="absolute inset-0 rounded-md bg-surface-raised" />}
              <span className="relative">{by === "feature" ? t.preview.byFeature : t.preview.byFilament}</span>
            </button>
          ))}
        </div>
        <ul className="flex flex-col gap-1">
          {colorBy === "feature"
            ? FEATURES.map((f, i) =>
                present.has(i) && f !== "travel" ? (
                  <li key={f} className="flex items-center gap-2">
                    <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: FEATURE_COLORS[f] }} />
                    {t.preview.features[f] ?? f}
                  </li>
                ) : null,
              )
            : [...tools].sort().map((tool) => (
                <li key={tool} className="flex items-center gap-2">
                  <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: slotColors[tool] }} />
                  {t.sidebar.slot(tool + 1)}
                </li>
              ))}
        </ul>
      </motion.div>

      <div className="pointer-events-auto absolute top-4 right-4 bottom-44 z-10 flex flex-col items-center gap-2">
        <span className="glass rounded-lg px-2 py-1 text-[11px] font-medium tabular-nums">
          {t.preview.height(formatNumber(layers[current]?.z ?? 0, 2))}
        </span>
        <VerticalSlider
          min={0}
          max={Math.max(0, total - 1)}
          value={current}
          onChange={onUpTo}
          label="Camada"
          valueText={t.preview.layer(current + 1, total)}
        />
        <span className="glass rounded-lg px-2 py-1 text-[11px] tabular-nums">{t.preview.layer(current + 1, total)}</span>
      </div>

      <Summary result={result} />
    </>
  );
}

function Summary({ result }: { result: SliceResult }) {
  const { state } = useSlicer();
  const [open, setOpen] = useState(false);
  const { summary, cost, engine } = result;
  const grams = summary.gramsPerFilament.reduce((a, b) => a + b, 0);
  return (
    <motion.section
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1 }}
      aria-label={t.preview.summary}
      className="glass pointer-events-auto absolute top-3 left-1/2 z-10 w-[min(560px,calc(100%-30rem))] -translate-x-1/2 rounded-2xl p-3"
    >
      <dl className="grid grid-cols-4 gap-3">
        <Stat label={t.slice.time} value={formatDuration(summary.printSeconds)} />
        <Stat label={t.slice.filament} value={formatGrams(grams)} />
        <Stat label={t.slice.layers} value={formatNumber(summary.layerCount)} />
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="rounded-lg text-left hover:bg-white/5">
          <Stat label={t.slice.costTotal} value={formatMoney(cost.total)} accent />
        </button>
      </dl>
      {open && (
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 border-t border-white/10 pt-2 text-xs">
          <Line label={t.slice.costFilament} value={formatMoney(cost.filament)} />
          <Line label={t.slice.costEnergy} value={formatMoney(cost.energy)} />
          <Line label={t.slice.costWear} value={formatMoney(cost.machineWear)} />
          <Line label={t.slice.costFailures} value={formatMoney(cost.failures)} />
          {summary.gramsPerFilament.length > 1 &&
            summary.gramsPerFilament.map((g, i) => (
              <Line key={i} label={t.slice.perSlot(i + 1)} value={formatGrams(g)} dot={state.slots[i]?.color} />
            ))}
          <p className="col-span-2 mt-1 text-faint">
            {t.slice.costHint} {t.slice.engine(engine.name, engine.version)}.
          </p>
        </div>
      )}
    </motion.section>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="px-1">
      <dt className="text-[11px] text-faint">{label}</dt>
      <dd className={`text-base font-semibold tabular-nums ${accent ? "text-mint" : ""}`}>{value}</dd>
    </div>
  );
}

function Line({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-muted">
      <span className="flex items-center gap-1.5">
        {dot && <span className="size-2 rounded-full" style={{ background: dot }} />}
        {label}
      </span>
      <span className="text-fg tabular-nums">{value}</span>
    </div>
  );
}
