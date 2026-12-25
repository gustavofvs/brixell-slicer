import { ArrowLeft, ArrowLeftRight, Eraser, Paintbrush, PaintBucket, Rows3, Sparkles, Stamp } from "@/components/icons";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { cn } from "@/lib/utils";
import { getLocale } from "@/lib/locale";
import { orientMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import { channelOf, wholeValues, type PaintChannel, type PaintMode } from "../paint";
import type { AreaBy, PaintTool } from "../painting/Painter";
import { countSwaps, heightRow } from "../painting/swaps";
import type { Painting } from "../painting/usePainting";
import { MAX_SLOTS } from "../state";
import { useSlicer } from "../SlicerContext";
import { PAINT_COLORS } from "../viewport/colors";
import { PaintIdeas } from "./PaintIdeas";

const MARKS = {
  support: ["supportEnforce", "supportBlock"],
  seam: ["seamEnforce", "seamBlock"],
} as const;

const TOOLS: { tool: Exclude<PaintTool, "stamp">; Icon: typeof Paintbrush }[] = [
  { tool: "brush", Icon: Paintbrush },
  { tool: "area", Icon: PaintBucket },
  { tool: "height", Icon: Rows3 },
  { tool: "swap", Icon: ArrowLeftRight },
];

const choice =
  "rounded-xl text-xs text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97]";
const chosen = "bg-foreground/12 font-medium text-foreground hover:bg-foreground/12";

/** The paint tool (P): colours, support and seams, by brush, area or height, on one part or on all alike. */
export function PaintPanel({ painting }: { painting: Painting }) {
  const { state, dispatch } = useSlicer();
  const { options, change, selected, canPaintColors } = painting;
  const [ideas, setIdeas] = useState(false);
  const [channel, setChannel] = useState<PaintChannel>(channelOf(options.mode));
  const p = t.paint;

  const openChannel = (next: PaintChannel) => {
    setChannel(next);
    if (next === "color") {
      if (canPaintColors) change({ mode: { color: 2 }, erase: false });
    } else change({ mode: MARKS[next][0], erase: false });
  };
  const showIdeas = ideas && selected && channel === "color" && canPaintColors;

  return (
    <motion.aside
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 12, transition: { duration: 0.12 } }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      aria-label={p.title}
      className="glass pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex max-h-[calc(100%-5.5rem)] w-[19rem] flex-col gap-3.5 overflow-y-auto rounded-3xl p-3.5"
    >
      {showIdeas ? (
        <>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="icon-sm" aria-label={p.ideas.back} onClick={() => setIdeas(false)}>
              <ArrowLeft />
            </Button>
            <p className="flex-1 text-sm font-semibold">{p.ideas.title}</p>
          </div>
          <PaintIdeas key={selected.id} object={selected} painting={painting} />
          <Repeat painting={painting} />
        </>
      ) : (
        <>
          <div role="radiogroup" aria-label={p.title} className="grid grid-cols-3 gap-1">
            {(["color", "support", "seam"] as const).map((c) => (
              <button key={c} type="button" role="radio" aria-checked={channel === c} onClick={() => openChannel(c)} className={cn(choice, "h-8", channel === c && chosen)}>
                {p.channels[c]}
              </button>
            ))}
          </div>

          {channel === "color" && !canPaintColors ? (
            <div className="space-y-2 text-xs text-muted-foreground">
              <p>{painting.several ? p.oneColor : p.oneFilament}</p>
              {painting.several && state.slots.length < MAX_SLOTS && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    dispatch({ type: "addSlot" });
                    change({ mode: { color: 2 }, erase: false });
                  }}
                >
                  {p.addColor}
                </Button>
              )}
            </div>
          ) : (
            <>
              <Palette painting={painting} channel={channel} />
              {channel === "color" && (
                <Button variant="secondary" size="sm" disabled={!selected} onClick={() => setIdeas(true)}>
                  <Sparkles />
                  {p.ideas.open}
                </Button>
              )}
              <Tools painting={painting} channel={channel} />
              {selected ? <Repeat painting={painting} /> : <p className="text-xs text-muted-foreground">{p.pick}</p>}
              <div className="space-y-1 text-xs text-muted-foreground">
                {channel === "color" && selected && <Swaps painting={painting} />}
                <p>{p.erase}</p>
                {channel === "color" && <p>{p.keys}</p>}
              </div>
              {selected && painting.painted && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="self-start"
                  onClick={() => painting.commit([selected.id, ...(options.together ? painting.copies : [])].map((id) => ({ id, paint: undefined })))}
                >
                  {p.clear}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </motion.aside>
  );
}

function Palette({ painting: { options, change }, channel }: { painting: Painting; channel: PaintChannel }) {
  const p = t.paint;
  const eraser = (
    <button
      type="button"
      role="radio"
      aria-checked={options.erase}
      aria-label={p.eraser}
      title={p.eraser}
      onClick={() => change({ erase: true })}
      className={cn("flex size-9 items-center justify-center rounded-xl bg-foreground/8 outline-none transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", options.erase && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}
    >
      <Eraser className="size-4" />
    </button>
  );
  const isOn = (m: PaintMode) => !options.erase && JSON.stringify(options.mode) === JSON.stringify(m);
  if (channel === "color")
    return (
      <div role="radiogroup" aria-label={p.channels.color} className="flex flex-wrap gap-2 p-0.5">
        {options.slotColors.map((c, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={isOn({ color: i + 1 })}
            aria-label={p.slot(i + 1)}
            title={p.slot(i + 1)}
            onClick={() => change({ mode: { color: i + 1 }, erase: false })}
            className={cn(
              "flex size-9 items-center justify-center rounded-xl text-xs font-semibold outline-none transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
              isOn({ color: i + 1 }) && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
            )}
            style={{ background: c, color: readableOn(c) }}
          >
            {i + 1}
          </button>
        ))}
        {eraser}
      </div>
    );
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={p.channels[channel]} className="flex items-center gap-1.5">
        {MARKS[channel].map((m) => (
          <button key={m} type="button" role="radio" aria-checked={isOn(m)} onClick={() => change({ mode: m, erase: false })} className={cn(choice, "flex h-9 flex-1 items-center gap-2 px-2.5 text-left", isOn(m) && chosen)}>
            <span className="size-3 shrink-0 rounded-full" style={{ background: PAINT_COLORS[m] }} />
            {p.modes[m]}
          </button>
        ))}
        {eraser}
      </div>
      {typeof options.mode === "string" && <p className="text-xs text-muted-foreground">{p.explain[options.mode]}</p>}
    </div>
  );
}

function Tools({ painting: { options, change, looking }, channel }: { painting: Painting; channel: PaintChannel }) {
  const p = t.paint;
  const tools = channel === "color" ? TOOLS : TOOLS.slice(0, 2);
  return (
    <div className="space-y-2.5">
      <div role="radiogroup" aria-label={p.toolsLabel} className={cn("grid gap-1", channel === "color" ? "grid-cols-4" : "grid-cols-2")}>
        {tools.map(({ tool, Icon }) => (
          <button key={tool} type="button" role="radio" aria-checked={options.tool === tool} onClick={() => change({ tool })} className={cn(choice, "flex h-14 flex-col items-center justify-center gap-1", options.tool === tool && chosen)}>
            <Icon className="size-4.5" />
            {p.tools[tool]}
          </button>
        ))}
      </div>
      {options.tool !== "stamp" && <p className="text-xs text-muted-foreground">{p.toolHints[options.tool]}</p>}

      {options.tool === "brush" && (
        // The slider runs by ratio: small brushes need finer steps than big ones.
        <Setting label={p.radius} value={`${mm(options.radius)} mm`}>
          <Slider thumbLabel={p.radius} min={0} max={100} step={1} value={[(Math.log(options.radius / 0.5) / Math.log(100)) * 100]} onValueChange={([v]) => change({ radius: Math.round(0.5 * 100 ** (v! / 100) * 10) / 10 })} />
        </Setting>
      )}
      {options.tool === "height" && (
        <Setting label={p.band} value={`${mm(options.band)} mm`}>
          <Slider thumbLabel={p.band} min={0} max={100} step={1} value={[(Math.log(options.band / 0.2) / Math.log(250)) * 100]} onValueChange={([v]) => change({ band: Math.round(0.2 * 250 ** (v! / 100) * 10) / 10 })} />
        </Setting>
      )}
      {options.tool === "area" && (
        <>
          <div role="radiogroup" aria-label={p.areaByLabel} className="grid grid-cols-2 gap-1">
            {(["shape", "face"] as AreaBy[]).map((by) => (
              <button key={by} type="button" role="radio" aria-checked={options.areaBy === by} onClick={() => change({ areaBy: by })} className={cn(choice, "h-8", options.areaBy === by && chosen)}>
                {p.areaBy[by]}
              </button>
            ))}
          </div>
          {options.areaBy === "shape" ? (
            <>
              <Setting label={p.shapeSize} value={p.shapeSizes[options.level]!}>
                <Slider thumbLabel={p.shapeSize} min={0} max={2} step={1} value={[options.level]} onValueChange={([v]) => change({ level: v as 0 | 1 | 2 })} />
              </Setting>
              {looking !== "no" && (
                <p role="status" className="text-xs text-muted-foreground">
                  {looking === "yes" ? p.looking : p.lookFailed}
                </p>
              )}
            </>
          ) : (
            <Setting label={p.angle} value={options.angle >= 180 ? p.angleAll : `${options.angle}°`}>
              <Slider thumbLabel={p.angle} min={5} max={95} step={5} value={[Math.min(95, options.angle)]} onValueChange={([v]) => change({ angle: v! > 90 ? 180 : v! })} />
            </Setting>
          )}
        </>
      )}
    </div>
  );
}

const mm = (v: number) => v.toLocaleString(getLocale(), { maximumFractionDigits: 1 });

function Setting({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{value}</span>
      </p>
      {children}
    </div>
  );
}

/** Paint one, paint all: the copies along with it, or its painting on parts already there. */
function Repeat({ painting }: { painting: Painting }) {
  const { selected, copies, others, options, change, repeat, painted } = painting;
  const r = t.paint.repeat;
  if (!selected || others.length === 0) return null;
  const stamping = options.tool === "stamp";
  // The copies already look like this one: nothing to repeat on them.
  const behind = copies.filter((id) => {
    const o = painting.objects.find((x) => x.id === id);
    return o && (o.paint !== selected.paint || o.filament !== selected.filament);
  });
  return (
    <section aria-label={r.title} className="space-y-2 rounded-2xl bg-foreground/5 p-2.5">
      <p className="text-xs font-medium">{r.title}</p>
      {copies.length > 0 && (
        <label className="flex items-center justify-between gap-2 text-xs">
          {r.together(copies.length)}
          <Switch checked={options.together} onCheckedChange={(together) => change({ together })} />
        </label>
      )}
      {stamping ? (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground">{painted ? r.stampOn : r.bare}</span>
          <Button size="xs" onClick={() => change({ tool: "brush" })}>
            {r.stampDone}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {behind.length > 0 && (
            <Button variant="secondary" size="xs" disabled={!painted} onClick={() => void repeat(selected.id, behind)}>
              {r.copies(behind.length)}
            </Button>
          )}
          {others.length > copies.length && (
            <Button variant="secondary" size="xs" disabled={!painted} onClick={() => void repeat(selected.id, others)}>
              {r.all(others.length)}
            </Button>
          )}
          <Button variant="secondary" size="xs" disabled={!painted} onClick={() => change({ tool: "stamp" })}>
            <Stamp />
            {r.stamp}
          </Button>
        </div>
      )}
    </section>
  );
}

/** What the painting costs, right after each stroke. */
function Swaps({ painting: { selected, layer } }: { painting: Painting }) {
  const [swaps, setSwaps] = useState<number | null>(null);
  const { report, placement, footprint, filament, paint, id } = selected!;
  useEffect(() => {
    // After the stroke is drawn: counting must never hold the brush.
    const timer = window.setTimeout(() => {
      const mesh = meshCache.get(id);
      if (!mesh) return;
      const whole = wholeValues(paint, "color", mesh.indices.length / 3);
      const fine = paint?.fine?.color ?? {};
      setSwaps(countSwaps(mesh, heightRow(orientMatrix(report, placement), footprint.lift), layer, filament, (tri) => fine[tri] ?? whole[tri]!));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [id, report, placement, footprint, filament, paint, layer]);
  return swaps === null ? null : <p className="text-foreground">{t.paint.swaps(swaps)}</p>;
}
