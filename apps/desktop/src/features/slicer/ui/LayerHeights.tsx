import { Eraser, Sparkles, Waves } from "@/components/icons";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { api, asAppError } from "../api";
import { errorMessage } from "../errors";
import { orientMatrix, placementMatrix } from "../geometry";
import { brush, layerCount, samples, smooth, toProfile, type Sample } from "../layerProfile";
import { useSlicer } from "../SlicerContext";
import { effectiveValues, type PlateObject } from "../state";
import { NumberField } from "./NumberField";

const W = 280;
const H = 340;
const PAD = 28;

/**
 * Variable layer height of one part: a curve of layer height (across) by
 * height on the part (up). Drag on it to paint thinner or thicker layers
 * there, as with Orca's brush; "Adaptativa" fits the curve to the shape.
 */
export function LayerHeights({ object }: { object: PlateObject }) {
  const { state, dispatch } = useSlicer();
  const machine = state.setup?.machine;
  const values = effectiveValues(state);
  const base = Number(values.layer_height) || 0.2;
  const first = Number(values.initial_layer_print_height) || base;
  const limits: [number, number] = [machine?.minLayerHeight ?? 0.07, machine?.maxLayerHeight ?? Math.max(0.3, base)];
  const top = Math.max(0.1, object.footprint.height);
  const [quality, setQuality] = useState(0.5);
  const [radius, setRadius] = useState(() => Math.max(1, Math.round(top * 0.08)));
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Sample[] | null>(null);
  const painting = useRef(false);
  const list = draft ?? samples(object.layerHeights ?? [], base, top);

  const save = (next: Sample[]) => dispatch({ type: "setObjectExtras", id: object.id, extras: { layerHeights: toProfile(next, base) } });
  const x = (h: number) => PAD + ((h - limits[0]) / (limits[1] - limits[0])) * (W - 2 * PAD);
  const y = (z: number) => H - PAD - (z / top) * (H - 2 * PAD);
  const at = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const py = ((e.clientY - box.top) / box.height) * H;
    const h = limits[0] + ((px - PAD) / (W - 2 * PAD)) * (limits[1] - limits[0]);
    const z = ((H - PAD - py) / (H - 2 * PAD)) * top;
    return { z: Math.min(top, Math.max(0, z)), h };
  };
  const paint = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = at(e);
    setDraft((d) => brush(d ?? list, p.z, p.h, radius, limits));
  };

  const adaptive = async () => {
    if (!machine) return;
    setBusy(true);
    try {
      const matrix = placementMatrix(orientMatrix(object.report, object.placement), object.placement, object.footprint).toArray();
      const profile = await api.adaptiveLayers(object.id, matrix, machine.name, quality);
      dispatch({ type: "setObjectExtras", id: object.id, extras: { layerHeights: profile.length > 0 ? profile : undefined } });
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const path = list.map((s, i) => `${i === 0 ? "M" : "L"}${x(s.h).toFixed(1)},${y(s.z).toFixed(1)}`).join(" ");
  const layers = layerCount(toProfile(list, base) ?? [], base, first, top);
  const flatLayers = layerCount([], base, first, top);

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-5">
      <svg
        role="img"
        aria-label={t.layers.chart}
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        className="cursor-crosshair touch-none rounded-2xl border border-border bg-card select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          painting.current = true;
          paint(e);
        }}
        onPointerMove={(e) => painting.current && paint(e)}
        onPointerUp={() => {
          painting.current = false;
          if (draft) save(draft);
          setDraft(null);
        }}
      >
        <line x1={x(base)} x2={x(base)} y1={PAD} y2={H - PAD} className="stroke-muted-foreground/50" strokeDasharray="4 4" />
        <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} className="stroke-border" />
        <line x1={PAD} x2={PAD} y1={PAD} y2={H - PAD} className="stroke-border" />
        <text x={PAD} y={H - 8} className="fill-muted-foreground text-[10px]">
          {formatNumber(limits[0], 2)}
        </text>
        <text x={W - PAD} y={H - 8} textAnchor="end" className="fill-muted-foreground text-[10px]">
          {formatNumber(limits[1], 2)} mm
        </text>
        <text x={PAD - 4} y={PAD + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">
          {Math.round(top)}
        </text>
        <path d={path} fill="none" className="stroke-primary" strokeWidth={2.5} strokeLinejoin="round" />
      </svg>
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-xs text-muted-foreground">{t.layers.hint}</p>
        <p className="text-sm tabular-nums">{t.layers.count(layers, flatLayers)}</p>
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium">{t.layers.quality}</span>
          <Slider value={[quality]} min={0} max={1} step={0.05} onValueChange={([v]) => setQuality(v ?? 0.5)} thumbLabel={t.layers.quality} />
          <div className="flex justify-between text-2xs text-muted-foreground">
            <span>{t.layers.faster}</span>
            <span>{t.layers.finer}</span>
          </div>
          <Button variant="secondary" size="sm" className="w-fit" disabled={busy} onClick={() => void adaptive()}>
            <Sparkles />
            {t.layers.adaptive}
          </Button>
        </div>
        <NumberField label={t.layers.radius} value={radius} min={0.5} max={Math.max(1, top)} step={0.5} unit="mm" onCommit={setRadius} />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => save(smooth(list, 3))}>
            <Waves />
            {t.layers.smooth}
          </Button>
          <Button variant="ghost" size="sm" disabled={!object.layerHeights} onClick={() => dispatch({ type: "setObjectExtras", id: object.id, extras: { layerHeights: undefined } })}>
            <Eraser />
            {t.layers.reset}
          </Button>
        </div>
      </div>
    </div>
  );
}
