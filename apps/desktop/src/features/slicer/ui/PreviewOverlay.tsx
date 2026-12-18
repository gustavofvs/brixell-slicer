import { ChevronDown } from "lucide-react";
import { motion } from "motion/react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n/pt-BR";
import { formatDuration, formatGrams, formatMoney, formatNumber } from "@/lib/format";
import { useSlicer } from "../SlicerContext";
import { FEATURES, type LayerPaths, type SliceResult } from "../types";
import { FEATURE_COLORS } from "../viewport/colors";

interface Props {
  layers: LayerPaths[];
  upTo: number;
  onUpTo: (layer: number) => void;
  colorBy: "feature" | "filament";
  onColorBy: (by: "feature" | "filament") => void;
  result: SliceResult;
}

/** Legend with the totals (top right) and the layer slider (right edge), as in Anycubic Slicer Next. */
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
  const { summary, cost, engine } = result;
  const grams = summary.gramsPerFilament.reduce((a, b) => a + b, 0);

  return (
    <>
      <motion.section
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
        aria-label={t.preview.summary}
        className="glass pointer-events-auto absolute top-3 right-16 z-10 flex max-h-[calc(100%-1.5rem)] w-72 flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <span className="text-xs text-muted-foreground">{t.preview.colorBy}</span>
          <Tabs value={colorBy} onValueChange={(v) => onColorBy(v as "feature" | "filament")}>
            <TabsList aria-label={t.preview.colorBy} className="h-7">
              <TabsTrigger value="feature" className="h-6 px-2 text-xs">
                {t.preview.byFeature}
              </TabsTrigger>
              <TabsTrigger value="filament" className="h-6 px-2 text-xs">
                {t.preview.byFilament}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <ScrollArea className="flex-1">
          <ul className="flex flex-col px-3 py-2 text-sm">
            {colorBy === "feature"
              ? FEATURES.map((f, i) =>
                  present.has(i) && f !== "travel" ? (
                    <li key={f} className="flex h-6 items-center gap-2">
                      <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: FEATURE_COLORS[f] }} />
                      {t.preview.features[f] ?? f}
                    </li>
                  ) : null,
                )
              : [...tools].sort().map((tool) => (
                  <li key={tool} className="flex h-6 items-center gap-2">
                    <span aria-hidden="true" className="size-2.5 rounded-full ring-1 ring-border-strong" style={{ background: slotColors[tool] }} />
                    {t.sidebar.slot(tool + 1)}
                  </li>
                ))}
          </ul>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border px-3 py-3">
            <Stat label={t.slice.time} value={formatDuration(summary.printSeconds)} />
            <Stat label={t.slice.filament} value={formatGrams(grams)} />
            <Stat label={t.slice.layers} value={formatNumber(summary.layerCount)} />
            <Stat label={t.slice.costTotal} value={formatMoney(cost.total)} accent />
          </dl>
          <Collapsible className="border-t border-border">
            <CollapsibleTrigger className="group flex h-9 w-full items-center justify-between px-3 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {t.slice.cost}
              <ChevronDown className="size-3.5 transition-transform duration-200 group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="flex flex-col gap-1 px-3 pb-3 text-xs">
                <Line label={t.slice.costFilament} value={formatMoney(cost.filament)} />
                <Line label={t.slice.costEnergy} value={formatMoney(cost.energy)} />
                <Line label={t.slice.costWear} value={formatMoney(cost.machineWear)} />
                <Line label={t.slice.costFailures} value={formatMoney(cost.failures)} />
                {summary.gramsPerFilament.length > 1 &&
                  summary.gramsPerFilament.map((g, i) => <Line key={i} label={t.slice.perSlot(i + 1)} value={formatGrams(g)} dot={state.slots[i]?.color} />)}
                <p className="mt-1 text-muted-foreground">
                  {t.slice.costHint} {t.slice.engine(engine.name, engine.version)}.
                </p>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </ScrollArea>
      </motion.section>

      <div className="pointer-events-auto absolute top-3 right-3 bottom-3 z-10 flex w-11 flex-col items-center gap-2">
        <span className="glass rounded-lg px-1.5 py-1 text-2xs font-medium tabular-nums">{formatNumber(layers[current]?.z ?? 0, 2)}</span>
        <div className="glass flex min-h-0 flex-1 justify-center rounded-full py-3">
          <Slider
            orientation="vertical"
            min={0}
            max={Math.max(0, total - 1)}
            value={[current]}
            onValueChange={([v]) => onUpTo(v ?? 0)}
            aria-label="Camada"
            thumbLabel={`Camada ${t.preview.layer(current + 1, total)}`}
          />
        </div>
        <span className="glass rounded-lg px-1.5 py-1 text-2xs tabular-nums">{current + 1}</span>
      </div>
    </>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`text-base font-semibold tabular-nums ${accent ? "text-success" : ""}`}>{value}</dd>
    </div>
  );
}

function Line({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-muted-foreground">
      <span className="flex items-center gap-1.5">
        {dot && <span className="size-2 rounded-full" style={{ background: dot }} />}
        {label}
      </span>
      <span className="text-foreground tabular-nums">{value}</span>
    </div>
  );
}
