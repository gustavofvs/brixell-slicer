import { ArrowRightLeft, ChevronDown, CirclePause, Eye, EyeOff, FileCode2, Pause, Play } from "@/components/icons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Hint } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { formatDuration, formatGrams, formatMoney, formatNumber, formatSpan } from "@/lib/format";
import { cn } from "@/lib/utils";
import { openQuote } from "../../quote/quoteModel";
import { api } from "../api";
import { GRADIENT_MODES, GRADIENT_UNITS, isGradient, RAMP_CSS, valueRange, type ColorBy } from "../colorModes";
import { changeMoves, changesUntil } from "../colorChanges";
import { useSlicer } from "../SlicerContext";
import { hasPause, pauseLayer, togglePause } from "../pauses";
import { colorsOf, setColorChange, severalFilaments } from "../state";
import { printTimes } from "../timing";
import { BEAD, usedKinds } from "../viewport/beads";
import { FEATURES, type LayerPaths, type PreviewPaths, type SliceResult } from "../types";
import { FEATURE_COLORS } from "../viewport/colors";
import { FloatingNotice } from "./FloatingNotice";
import { PrimeNotice } from "./PrimeNotice";
import { SwapPanel } from "./SwapPanel";

/** More stops than this would only paint the layer slider over. */
const MAX_MARKS = 40;

interface Props {
  layers: LayerPaths[];
  /** The lines the layers point into, for the filament of each one. */
  paths: PreviewPaths;
  upTo: number;
  onUpTo: (layer: number) => void;
  moves: number | null;
  onMoves: (moves: number | null) => void;
  colorBy: ColorBy;
  onColorBy: (by: ColorBy) => void;
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  result: SliceResult;
  /** Heights (mm) where the print stops for a filament swap or an insert. */
  pauses: number[];
  onPauses: (pauses: number[]) => void;
}

/** Color ramp with its lowest, middle and highest value, for the value color modes. */
function RampLegend({ mode, layers }: { mode: Exclude<ColorBy, "feature" | "filament">; layers: LayerPaths[] }) {
  const [lo, hi] = useMemo(() => valueRange(mode, layers), [mode, layers]);
  const { unit, digits } = GRADIENT_UNITS[mode];
  const label = (v: number) => `${formatNumber(v, digits)} ${unit}`;
  return (
    <figure className="flex flex-col gap-1.5 px-3 py-3" aria-label={t.preview.rampLabel(t.preview.byValue[mode], label(lo), label(hi))}>
      <div aria-hidden="true" className="h-2.5 rounded-full" style={{ background: RAMP_CSS }} />
      <figcaption className="flex justify-between text-2xs text-muted-foreground tabular-nums">
        <span>{label(lo)}</span>
        <span>{label((lo + hi) / 2)}</span>
        <span>{label(hi)}</span>
      </figcaption>
    </figure>
  );
}

/** Legend with the totals (top right) and the layer slider (right edge), as in Anycubic Slicer Next. */
export function PreviewOverlay({ layers, paths, upTo, onUpTo, moves, onMoves, colorBy, onColorBy, hidden, onToggle, result, pauses, onPauses }: Props) {
  const { state, dispatch, actions } = useSlicer();
  const colors = colorsOf(state.slice);
  // A filament change needs a new slice: start it once the change is in the state.
  const resliceRef = useRef(false);
  useEffect(() => {
    if (resliceRef.current && state.slice.status === "done" && state.slice.stale) {
      resliceRef.current = false;
      void actions.slice();
    }
  }, [state.slice, actions]);
  const changeColor = (z: number, slot: number | null) => {
    resliceRef.current = true;
    dispatch({ type: "setColorChanges", colors: setColorChange(colors, z, slot) });
  };
  const total = layers.length;
  const layerZ = useMemo(() => layers.map((l) => l.z), [layers]);
  const current = Math.min(upTo, total - 1);
  const pausedHere = layers[current] !== undefined && hasPause(pauses, layers[current].z);
  const layerMoves = layers[current]?.features.length ?? 0;
  const move = moves === null ? layerMoves - 1 : Math.min(moves, layerMoves - 1);
  const gcodeLine = layers[current]?.lines[Math.max(move, 0)] ?? 0;
  const play = usePlayback({ layers, current, move, onUpTo, onMoves });
  const userUpTo = (layer: number) => {
    play.stop();
    onUpTo(layer);
  };
  const userMoves = (m: number | null) => {
    play.stop();
    onMoves(m);
  };
  usePreviewKeys({ current, total, move, layerMoves, onUpTo: userUpTo, onMoves: userMoves, onPlay: play.toggle });
  const { present, tools } = useMemo(() => usedKinds(layers), [layers]);
  const slotColors = state.slots.map((s) => s.color);
  const { summary, cost, engine } = result;
  const swaps = summary.changes ?? summary.swaps ?? [];
  const changes = summary.filamentChanges;
  const moveOfChange = useMemo(() => changeMoves(paths), [paths]);
  // Whole print shown: every change, also one that no line follows.
  const changesDone =
    current === total - 1 && moves === null ? changes : Math.min(changes, changesUntil(moveOfChange, (layers[current]?.start ?? 0) + Math.max(move, 0)));
  const nowTool = (paths.beads[BEAD * ((layers[current]?.start ?? 0) + Math.max(move, 0) + 1) - 1] ?? 0) >> 8;
  const grams = summary.gramsPerFilament.reduce((a, b) => a + b, 0);
  const times = useMemo(() => printTimes(layers, summary.printSeconds), [layers, summary.printSeconds]);
  const share = (seconds: number) =>
    t.preview.timeShare(formatSpan(seconds), `${formatNumber(summary.printSeconds > 0 ? (seconds / summary.printSeconds) * 100 : 0)}%`);
  const travel = FEATURES.indexOf("travel");

  return (
    <>
      <div className="pointer-events-none absolute top-3 right-20 bottom-18 z-10 flex w-72 flex-col gap-2">
        <motion.section
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          aria-label={t.preview.summary}
          data-lesson="summary"
          className={cn(
            "glass pointer-events-auto flex min-h-40 shrink-0 flex-col overflow-hidden rounded-2xl",
            state.manualSwap ? "max-h-[45%]" : "max-h-[60%]",
          )}
        >
          <FloatingNotice
            slice={summary}
            className="m-2 mb-0 shrink-0 text-xs"
            onShow={(z) => userUpTo(Math.max(0, layerZ.findIndex((h) => h >= z - 1e-3)))}
          />
          <PrimeNotice figure={summary.primeFigure} className="m-2 mb-0 shrink-0 text-xs" />
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <span className="text-xs text-muted-foreground">{t.preview.colorBy}</span>
            <Select value={colorBy} onValueChange={(v) => onColorBy(v as ColorBy)}>
              <SelectTrigger aria-label={t.preview.colorBy} className="h-7 w-40 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="feature">{t.preview.byFeature}</SelectItem>
                <SelectItem value="filament">{t.preview.byFilament}</SelectItem>
                {GRADIENT_MODES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {t.preview.byValue[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            {isGradient(colorBy) && <RampLegend mode={colorBy} layers={layers} />}
            <ul hidden={isGradient(colorBy)} className="flex flex-col px-1.5 py-1.5 text-sm" aria-label={t.preview.legendHint}>
              {colorBy === "feature"
                ? FEATURES.map((f, i) =>
                    present.has(i) && f !== "travel" ? (
                      <LegendItem
                        key={f}
                        id={`f${i}`}
                        hidden={hidden}
                        onToggle={onToggle}
                        label={t.preview.features[f] ?? f}
                        aside={share(times.byFeature[i] ?? 0)}
                      >
                        <span aria-hidden="true" className="size-2.5 rounded-sm ring-1 ring-foreground/25 ring-inset" style={{ background: FEATURE_COLORS[f] }} />
                      </LegendItem>
                    ) : null,
                  )
                : [...tools].sort().map((tool) => (
                    <LegendItem key={tool} id={`t${tool}`} hidden={hidden} onToggle={onToggle} label={t.sidebar.slot(tool + 1)}>
                      <span aria-hidden="true" className="size-2.5 rounded-full ring-1 ring-border-strong" style={{ background: slotColors[tool] }} />
                    </LegendItem>
                  ))}
              {colorBy === "feature" && (times.byFeature[travel] ?? 0) > 0 && (
                <li className="flex h-7 items-center gap-2 px-1.5 text-muted-foreground">
                  <span aria-hidden="true" className="size-2.5 rounded-sm border border-dashed border-border-strong" />
                  <span className="flex-1">{t.preview.features.travel}</span>
                  <span className="text-2xs tabular-nums">{share(times.byFeature[travel] ?? 0)}</span>
                  <span aria-hidden="true" className="size-3.5" />
                </li>
              )}
            </ul>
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
                  {summary.filamentChanges > 0 && (
                    <Line
                      label={state.manualSwap ? t.manualSwap.costLine : t.slice.aceChanges}
                      value={t.slice.aceChangesValue(
                        summary.filamentChanges,
                        summary.purgeGrams && summary.purgeGrams > 0 ? formatGrams(summary.purgeGrams) : undefined,
                      )}
                    />
                  )}
                  {summary.gramsPerFilament.length > 1 &&
                    summary.gramsPerFilament.map((g, i) => <Line key={i} label={t.slice.perSlot(i + 1)} value={formatGrams(g)} dot={state.slots[i]?.color} />)}
                  <p className="mt-1 text-muted-foreground">
                    {t.slice.costHint} {t.slice.engine(engine.name, engine.version)}.
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </ScrollArea>
          {/* Out of the scrolling part: on a short window the time and the cost must stay in sight. */}
          <dl data-lesson="totals" className="grid shrink-0 grid-cols-2 gap-x-3 gap-y-2 border-t border-border px-3 py-3">
            <Stat label={t.slice.time} value={formatDuration(summary.printSeconds)} />
            <Stat label={t.slice.filament} value={formatGrams(grams)} />
            <Stat label={t.slice.layers} value={formatNumber(summary.layerCount)} />
            <Stat label={t.slice.costTotal} value={formatMoney(cost.total)} accent />
            {changes > 0 && <Stat label={t.colorChanges.label} value={formatNumber(changes)} />}
            {changes > 0 && summary.purgeGrams !== undefined && summary.purgeGrams > 0 && <Stat label={t.slice.purge} value={formatGrams(summary.purgeGrams)} />}
          </dl>
          <div className="shrink-0 px-3 pb-3">
            <Button variant="secondary" size="sm" className="w-full" disabled={state.slice.status !== "done" || state.slice.stale} onClick={openQuote}>
              {t.quote.open}
            </Button>
          </div>
        </motion.section>
        {state.manualSwap && <SwapPanel result={result} onLayer={userUpTo} />}
        {gcodeLine > 0 && <GcodePanel line={gcodeLine} gcode={result.gcodePath} />}
      </div>

      <div className="glass @container pointer-events-auto absolute right-20 bottom-4 left-[334px] z-10 flex h-11 items-center gap-3 rounded-full px-4">
        <Hint label={play.playing ? t.preview.pause : t.preview.play} keys={t.common.spaceKey}>
          <button
            type="button"
            aria-label={play.playing ? t.preview.pause : t.preview.play}
            aria-pressed={play.playing}
            onClick={play.toggle}
            className="-ml-2 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none transition-[background-color,transform] duration-150 hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-90 [&_svg]:size-4"
          >
            {play.playing ? <Pause /> : <Play className="translate-x-px" />}
          </button>
        </Hint>
        <span className="hidden shrink-0 text-xs text-muted-foreground @2xl:inline">{t.preview.moves}</span>
        <span className="hidden shrink-0 rounded-full bg-accent px-2 py-0.5 text-2xs tabular-nums text-muted-foreground @md:inline">
          {t.preview.layerTime(formatSpan(times.byLayer[current] ?? 0))}
        </span>
        {changes > 0 && (
          <Hint label={t.colorChanges.here(changesDone, changes)}>
            <span
              role="status"
              aria-label={t.colorChanges.here(changesDone, changes)}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-2 py-0.5 text-2xs tabular-nums"
            >
              <span aria-hidden="true" className="size-2.5 rounded-full ring-1 ring-border-strong" style={{ background: slotColors[nowTool] }} />
              {t.colorChanges.of(changesDone, changes)}
              <ArrowRightLeft aria-hidden="true" className="size-3 text-muted-foreground" />
            </span>
          </Hint>
        )}
        <Slider
          className="min-w-10 flex-1"
          min={0}
          max={Math.max(0, layerMoves - 1)}
          value={[Math.max(move, 0)]}
          onValueChange={([v]) => userMoves(v ?? 0)}
          aria-label={t.preview.moves}
          thumbLabel={`${t.preview.moves} ${t.preview.move(move + 1, layerMoves)}`}
        />
        <span className="w-20 shrink-0 text-right text-2xs tabular-nums text-muted-foreground">{t.preview.move(move + 1, layerMoves)}</span>
        <Hint label={t.preview.speed}>
          <button
            type="button"
            aria-label={`${t.preview.speed}: ${play.speed}×`}
            onClick={play.nextSpeed}
            className="-mr-2 h-7 w-11 shrink-0 rounded-full text-xs font-medium tabular-nums outline-none transition-colors duration-100 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            {play.speed}×
          </button>
        </Hint>
      </div>

      <div data-lesson="layers" className="pointer-events-auto absolute top-3 right-3 bottom-3 z-10 flex w-14 flex-col items-center gap-2">
        <span className="glass min-w-12 rounded-lg px-1.5 py-1 text-center text-2xs font-medium whitespace-nowrap tabular-nums">{formatNumber(layers[current]?.z ?? 0, 2)}</span>
        <div className="glass relative flex min-h-0 flex-1 justify-center rounded-full py-3">
          {/* A mark on the track for each pause, like Orca's. */}
          {pauses.map((z) => {
            const i = pauseLayer(layerZ, z);
            if (i < 0 || total < 2) return null;
            return (
              <button
                key={z}
                type="button"
                aria-label={t.preview.pauseAt(formatNumber(layers[i]?.z ?? z, 2))}
                onClick={() => userUpTo(i)}
                className="absolute left-0.5 z-10 h-1 w-2.5 -translate-y-1/2 rounded-full bg-warning shadow-[0_0_6px] shadow-warning/70"
                style={{ top: `calc(0.75rem + (100% - 1.5rem) * ${1 - i / (total - 1)})` }}
              />
            );
          })}
          {colors.map((c) => {
            const i = pauseLayer(layerZ, c.z);
            if (i < 0 || total < 2) return null;
            return (
              <button
                key={`c${c.z}`}
                type="button"
                aria-label={t.preview.colorAt(formatNumber(layers[i]?.z ?? c.z, 2), c.slot)}
                onClick={() => userUpTo(i)}
                className="absolute right-0.5 z-10 h-1.5 w-2.5 -translate-y-1/2 rounded-full ring-1 ring-border-strong"
                style={{ top: `calc(0.75rem + (100% - 1.5rem) * ${1 - i / (total - 1)})`, background: state.slots[c.slot - 1]?.color }}
              />
            );
          })}
          {/* Filament changes that no height change above already marks. */}
          {swaps.length <= MAX_MARKS &&
            swaps
              .filter((s) => !colors.some((c) => pauseLayer(layerZ, c.z) === s.layer))
              .map((s, n) => (
                <span
                  key={`s${n}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute right-0.5 z-10 h-1.5 w-2.5 -translate-y-1/2 rounded-full ring-1 ring-border-strong"
                  style={{ top: `calc(0.75rem + (100% - 1.5rem) * ${1 - s.layer / Math.max(1, total - 1)})`, background: state.slots[s.to - 1]?.color }}
                />
              ))}
          <Slider
            orientation="vertical"
            min={0}
            max={Math.max(0, total - 1)}
            value={[current]}
            onValueChange={([v]) => userUpTo(v ?? 0)}
            aria-label={t.preview.layerSlider}
            thumbLabel={`${t.preview.layerSlider} ${t.preview.layer(current + 1, total)}`}
          />
        </div>
        <span className="glass min-w-12 rounded-lg px-1.5 py-1 text-center text-2xs whitespace-nowrap tabular-nums">{current + 1}</span>
        <Hint label={pausedHere ? t.preview.removePause : t.preview.addPause}>
          <button
            type="button"
            aria-pressed={pausedHere}
            aria-label={pausedHere ? t.preview.removePause : t.preview.addPause}
            onClick={() => layers[current] && onPauses(togglePause(pauses, layers[current].z))}
            className="glass flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-warning"
          >
            <CirclePause className="size-4" />
          </button>
        </Hint>
        {severalFilaments(state) && layers[current] && (
          <ColorChangeButton
            here={colors.find((c) => Math.abs(c.z - layers[current]!.z) < 0.005)?.slot ?? null}
            slots={state.slots}
            onPick={(slot) => changeColor(layers[current]!.z, slot)}
          />
        )}
      </div>
    </>
  );
}

/** Change to another ACE slot from this layer up (Orca's "change filament" on the slider). */
function ColorChangeButton({ here, slots, onPick }: { here: number | null; slots: { filament: string; color: string }[]; onPick: (slot: number | null) => void }) {
  return (
    <DropdownMenu>
      <Hint label={t.preview.addColorChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t.preview.addColorChange}
            aria-pressed={here !== null}
            className="glass flex size-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-primary"
            style={here !== null ? { color: slots[here - 1]?.color } : undefined}
          >
            <ArrowRightLeft className="size-4" />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent side="left" align="end" className="w-60">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t.preview.colorChangeHint}</DropdownMenuLabel>
        {slots.map((slot, i) => (
          <DropdownMenuItem key={i} onSelect={() => onPick(i + 1)}>
            <span aria-hidden="true" className="size-3 rounded-full ring-1 ring-border-strong" style={{ background: slot.color }} />
            {t.partMenu.slot(i + 1, slot.filament.replace(/ @.*$/, ""))}
          </DropdownMenuItem>
        ))}
        {here !== null && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onPick(null)}>{t.preview.removeColorChange}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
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

const GCODE_BEFORE = 6;
const GCODE_COUNT = 16;

/** The G-code around the current move, highlighted, as in Anycubic Slicer Next. */
function GcodePanel({ line, gcode }: { line: number; gcode: string }) {
  const from = Math.max(1, line - GCODE_BEFORE);
  const [loaded, setLoaded] = useState<{
    from: number;
    lines: string[];
  } | null>(null);

  useEffect(() => {
    let live = true;
    // A short wait keeps dragging the slider from asking for every move.
    const timer = setTimeout(() => {
      api
        .gcodeLines(from, GCODE_COUNT, gcode)
        .then((lines) => live && setLoaded({ from, lines }))
        .catch(() => live && setLoaded({ from, lines: [] }));
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [from, gcode]);

  return (
    <section aria-label={t.preview.gcode} className="glass pointer-events-auto flex min-h-0 shrink flex-col overflow-hidden rounded-2xl">
      <header className="flex items-center gap-1.5 border-b border-border px-3 py-2 text-xs font-medium">
        <FileCode2 aria-hidden="true" className="size-3.5 text-primary" />
        {t.preview.gcode}
        <span className="ml-auto font-normal text-muted-foreground tabular-nums">#{line}</span>
      </header>
      {loaded ? (
        <ol className="selectable py-1 font-mono text-2xs leading-5" title={t.preview.gcodeHint}>
          {loaded.lines.map((text, i) => {
            const n = loaded.from + i;
            const active = n === line;
            return (
              <li
                key={n}
                aria-current={active ? "true" : undefined}
                className={`flex gap-2 px-3 ${active ? "bg-primary/15 text-foreground" : "text-muted-foreground"}`}
              >
                <span className="w-12 shrink-0 text-right opacity-60 tabular-nums">{n}</span>
                <span className="truncate">{text}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="px-3 py-2 text-xs text-muted-foreground">{t.preview.gcodeLoading}</p>
      )}
    </section>
  );
}

/** Playback speeds, in moves per second. */
const SPEEDS = [1, 4, 16, 64] as const;
const BASE_MOVES_PER_SECOND = 20;

/**
 * The play button: walks the nozzle through every move, layer after layer,
 * like watching the print. Starts over when pressed at the very end.
 */
function usePlayback({
  layers,
  current,
  move,
  onUpTo,
  onMoves,
}: {
  layers: LayerPaths[];
  current: number;
  move: number;
  onUpTo: (layer: number) => void;
  onMoves: (moves: number | null) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(SPEEDS[1]);
  const latest = useRef({ layers, current, move, onUpTo, onMoves, speed });
  useLayoutEffect(() => {
    latest.current = { layers, current, move, onUpTo, onMoves, speed };
  });

  useEffect(() => {
    if (!playing) return;
    const { layers: all, current: from, move: at } = latest.current;
    const count = (l: number) => all[l]?.features.length ?? 0;
    let layer = from;
    let m = Math.max(at, 0);
    if (layer >= all.length - 1 && m >= count(layer) - 1) {
      layer = 0;
      m = 0;
      latest.current.onUpTo(0);
    }
    let last = performance.now();
    let carry = 0;
    let raf = 0;
    const tick = (now: number) => {
      carry += ((now - last) / 1000) * BASE_MOVES_PER_SECOND * latest.current.speed;
      last = now;
      const steps = Math.floor(carry);
      carry -= steps;
      m += steps;
      const startLayer = layer;
      while (m >= count(layer) && layer < all.length - 1) {
        m -= count(layer);
        layer += 1;
      }
      if (layer !== startLayer) latest.current.onUpTo(layer);
      if (m >= count(layer) - 1 && layer >= all.length - 1) {
        latest.current.onMoves(null);
        setPlaying(false);
        return;
      }
      if (steps > 0 || layer !== startLayer) latest.current.onMoves(m);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  return {
    playing,
    speed,
    toggle: () => setPlaying((p) => !p),
    stop: () => setPlaying(false),
    nextSpeed: () => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length] ?? SPEEDS[0]),
  };
}

/** ← → walk the moves of the layer, ↑ ↓ change layer, Space plays (skipped while typing or on a slider). */
function usePreviewKeys({
  current,
  total,
  move,
  layerMoves,
  onUpTo,
  onMoves,
  onPlay,
}: {
  current: number;
  total: number;
  move: number;
  layerMoves: number;
  onUpTo: (layer: number) => void;
  onMoves: (moves: number | null) => void;
  onPlay: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (el?.closest("input, textarea, select, [role=slider], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      if (e.key === " " && !el?.closest("button, a")) {
        e.preventDefault();
        onPlay();
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.min(total - 1, Math.max(0, current + (e.key === "ArrowUp" ? step : -step)));
        onUpTo(next);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const next = Math.min(layerMoves - 1, Math.max(0, move + (e.key === "ArrowRight" ? step : -step)));
        onMoves(next >= layerMoves - 1 ? null : next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, total, move, layerMoves, onUpTo, onMoves, onPlay]);
}

/** A legend line that hides or shows its lines in the 3D view when clicked. */
function LegendItem({
  id,
  label,
  hidden,
  onToggle,
  aside,
  children,
}: {
  id: string;
  label: string;
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Small text on the right, such as the time of that line type. */
  aside?: string;
  children: React.ReactNode;
}) {
  const off = hidden.has(id);
  return (
    <li>
      <button
        type="button"
        aria-pressed={!off}
        onClick={() => onToggle(id)}
        className="group flex min-h-7 w-full items-center gap-2 rounded-lg px-1.5 text-left transition-colors duration-100 outline-none hover:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring aria-[pressed=false]:text-muted-foreground"
      >
        <span className="flex group-aria-[pressed=false]:opacity-35">{children}</span>
        <span className="min-w-0 flex-1 leading-tight group-aria-[pressed=false]:line-through">{label}</span>
        {aside && <span className="shrink-0 text-2xs whitespace-nowrap tabular-nums text-muted-foreground">{aside}</span>}
        {off ? <EyeOff aria-hidden="true" className="size-3.5" /> : <Eye aria-hidden="true" className="size-3.5 opacity-0 group-hover:opacity-60" />}
      </button>
    </li>
  );
}
