import { t } from "../../../i18n/pt-BR";
import { formatNumber } from "../../../lib/format";
import { FEATURES, type LayerPaths } from "../types";
import { FEATURE_COLORS } from "../viewport/colors";

interface Props {
  layers: LayerPaths[];
  upTo: number;
  onUpTo: (layer: number) => void;
  colorBy: "feature" | "filament";
  onColorBy: (by: "feature" | "filament") => void;
  slotColors: string[];
}

/** Layer slider, color mode and legend, laid over the 3D view. */
export function PreviewControls({ layers, upTo, onUpTo, colorBy, onColorBy, slotColors }: Props) {
  const total = layers.length;
  const current = layers[Math.min(upTo, total - 1)];
  const present = new Set<number>();
  for (const l of layers) for (const f of l.features) present.add(f);
  const tools = new Set<number>();
  for (const l of layers) for (const f of l.tools) tools.add(f);

  return (
    <>
      <div className="pointer-events-auto absolute top-3 right-3 flex max-h-[calc(100%-6rem)] w-48 flex-col gap-2 overflow-auto rounded-lg border border-border bg-surface-raised/95 p-3 text-xs shadow-sm">
        <div role="group" aria-label={t.preview.colorBy} className="flex flex-col gap-1">
          <span className="text-muted">{t.preview.colorBy}</span>
          <div className="flex rounded-md border border-border p-0.5">
            {(["feature", "filament"] as const).map((by) => (
              <button
                key={by}
                type="button"
                aria-pressed={colorBy === by}
                onClick={() => onColorBy(by)}
                className="flex-1 rounded px-1.5 py-1 aria-pressed:bg-surface-sunken aria-pressed:font-medium"
              >
                {by === "feature" ? t.preview.byFeature : t.preview.byFilament}
              </button>
            ))}
          </div>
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
                  <span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: slotColors[tool] }} />
                  {t.slicer.slot(tool + 1)}
                </li>
              ))}
        </ul>
      </div>
      <div className="pointer-events-auto absolute right-3 bottom-3 left-3 flex items-center gap-3 rounded-lg border border-border bg-surface-raised/95 px-3 py-2 text-sm shadow-sm">
        <label htmlFor="layer-slider" className="shrink-0 tabular-nums">
          {t.preview.layer(Math.min(upTo, total - 1) + 1, total)}
          {current && <span className="ml-2 text-muted">{t.preview.height(formatNumber(current.z, 2))}</span>}
        </label>
        <input
          id="layer-slider"
          type="range"
          min={0}
          max={Math.max(0, total - 1)}
          value={Math.min(upTo, total - 1)}
          onChange={(e) => onUpTo(Number(e.target.value))}
          className="flex-1 accent-(--color-accent)"
        />
      </div>
    </>
  );
}
