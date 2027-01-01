import { motion } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { BRIXELL_EASE } from "@/lib/motion";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { AnimatedNumber } from "./LiveVisuals";

type Heat = "off" | "heating" | "ready";

function heatState(current: number | null, target: number | null | undefined): Heat {
  if (!target || current === null) return "off";
  return Math.abs(current - target) <= 3 ? "ready" : "heating";
}

const ARC = 270;
const R = 42;
const LEN = 2 * Math.PI * R * (ARC / 360);

interface GaugeProps {
  label: string;
  /** Line under the label, like the target. */
  sub: string;
  mark?: string;
  value: number | null;
  max: number;
  unit: string;
  target?: number | null;
  /** Of the arc; without one it rests in gray. */
  color?: string;
  /** What is measured, drawn in the opening of the arc. */
  figure: ReactNode;
  onOpen: () => void;
}

/** A round gauge: the arc fills toward the reading, a tick marks the target, and what it measures moves in the opening below. */
function Gauge({ label, sub, mark, value, max, unit, target, color, figure, onOpen }: GaugeProps) {
  const at = (v: number) => Math.max(0, Math.min(1, v / max));
  const arc = color ?? "var(--muted-foreground)";
  // The arc starts at the bottom left (135°) and runs clockwise 270°.
  const tick = target ? 135 + ARC * at(target) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-col items-center rounded-3xl px-1 pt-2 pb-3 text-center outline-none transition-colors duration-200 hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="relative block size-[116px] ultrawide:size-[148px]">
        <svg viewBox="0 0 100 100" className="size-full overflow-visible" aria-hidden="true">
          <g fill="none" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${LEN} 999`} transform="rotate(135 50 50)">
            <circle cx="50" cy="50" r={R} className="stroke-foreground/[0.08]" />
            <motion.circle
              cx="50"
              cy="50"
              r={R}
              initial={{ strokeDashoffset: LEN }}
              animate={{ strokeDashoffset: LEN * (1 - (value === null ? 0 : at(value))) }}
              transition={{ duration: 1.1, ease: BRIXELL_EASE }}
              // A round cap would leave a dot at zero.
              style={{ stroke: arc, transition: "stroke 600ms", opacity: value ? 1 : 0 }}
            />
          </g>
          {tick !== null && (
            <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.6, duration: 0.3 }}>
              <line x1={50 + R - 5} x2={50 + R + 5} y1="50" y2="50" className="stroke-foreground" strokeWidth="2.4" strokeLinecap="round" transform={`rotate(${tick} 50 50)`} />
            </motion.g>
          )}
        </svg>
        <span className="absolute inset-x-0 top-[33%] flex items-baseline justify-center">
          <span className="font-num text-[1.6rem] leading-none ultrawide:text-[2.05rem] font-semibold tracking-[-0.045em]">{value === null ? "—" : <AnimatedNumber value={value} />}</span>
          {value !== null && <span className="ml-px text-sm text-muted-foreground">{unit}</span>}
        </span>
        <span className="absolute inset-x-0 bottom-0 flex h-8 items-center justify-center" style={{ color: arc }} aria-hidden="true">
          {figure}
        </span>
      </span>
      <span className="mt-1.5 text-sm font-medium">{label}</span>
      {mark && <span className="text-xs font-medium text-primary">{mark}</span>}
      <span className="max-w-full truncate text-xs text-muted-foreground tabular-nums">{sub}</span>
    </button>
  );
}

export interface HeatGaugeProps {
  kind: "nozzle" | "bed" | "chamber";
  label: string;
  current: number | null;
  target: number | null | undefined;
  max: number;
  sub: string;
  mark?: string;
  onOpen: () => void;
}

/** One heater. Orange while it heats up, green once it is at the target. */
export function HeatGauge({ kind, current, target, ...rest }: HeatGaugeProps) {
  const heat = heatState(current, target);
  const color = heat === "ready" ? "var(--success)" : heat === "heating" ? "#f97316" : undefined;
  return (
    <Gauge
      {...rest}
      value={current}
      target={target}
      unit="°"
      color={color}
      figure={kind === "nozzle" ? <NozzleFigure hot={heat !== "off"} /> : <HeatFigure hot={heat !== "off"} plate={kind === "bed"} />}
    />
  );
}

/** The fan that cools the part: its blades turn as fast as it does. */
export function FanGauge({ speed, onOpen }: { speed: number | null; onOpen: () => void }) {
  const tx = t.printer.workbench;
  return (
    <Gauge
      label={tx.thermal.fanTitle}
      sub={speed === null ? tx.fanWhilePrinting : speed > 0 ? "\u00a0" : tx.thermal.off}
      value={speed}
      max={100}
      unit="%"
      color={speed ? "var(--gauge-air)" : undefined}
      figure={<FanFigure speed={speed ?? 0} />}
      onOpen={onOpen}
    />
  );
}

/** What is left on a spool, in its own color; the spool turns while it feeds the print. */
export function SpoolGauge({ color, percent, feeding, sub, onOpen }: { color: string; percent: number; feeding: boolean; sub: string; onOpen: () => void }) {
  return (
    <Gauge
      label={t.printer.workbench.task.filament}
      sub={sub}
      value={percent}
      max={100}
      unit="%"
      // White on a white card, or black on a dark one, still has to be seen.
      color={`color-mix(in oklab, ${color} 82%, var(--muted-foreground))`}
      figure={<SpoolFigure turning={feeding} />}
      onOpen={onOpen}
    />
  );
}

const FIGURE = "size-7 overflow-visible";

function NozzleFigure({ hot }: { hot: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={FIGURE} fill="currentColor">
      <path d="M6 1.500h12v4.500H6Z" opacity="0.45" />
      <path d="M7.500 7h9v3.500L13.600 15h-3.200L7.500 10.500Z" />
      {hot && <circle cx="12" cy="18" r="1.900" className="gauge-drip origin-center [transform-box:fill-box]" />}
    </svg>
  );
}

function HeatFigure({ hot, plate }: { hot: boolean; plate: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={FIGURE} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      {[6, 12, 18].map((x, i) => (
        <path
          key={x}
          d={`M${x} 14.500c-2.200-2.200 2.200-4.300 0-6.500s0-3.500 0-3.500`}
          className={hot ? "gauge-wave" : undefined}
          opacity={hot ? undefined : 0.35}
          style={{ "--wave": i } as CSSProperties}
        />
      ))}
      {plate && <path d="M3 20h18" strokeWidth="3.200" />}
    </svg>
  );
}

function FanFigure({ speed }: { speed: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn(FIGURE, speed > 0 && "gauge-turn")}
      style={{ "--turn": `${(2.4 - Math.min(speed, 100) * 0.018).toFixed(2)}s` } as CSSProperties}
    >
      {[0, 90, 180, 270].map((turn) => (
        <path key={turn} d="M12 10.500C8.500 9 8 4.500 10.500 2.200c3.500-.6 5.800 2.600 4.600 5.500-.5 1.300-1.600 2.200-3.100 2.800Z" transform={`rotate(${turn} 12 12)`} opacity={turn % 180 ? 0.6 : 1} />
      ))}
      <circle cx="12" cy="12" r="1.900" />
    </svg>
  );
}

function SpoolFigure({ turning }: { turning: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" className={cn(FIGURE, turning && "gauge-turn")} style={{ "--turn": "5s" } as CSSProperties}>
      <circle cx="12" cy="12" r="8.500" strokeWidth="4" />
      <circle cx="12" cy="12" r="2.200" strokeWidth="1.800" />
      <path d="M12 9V5.500M14.600 13.500l3 1.800M9.400 13.500l-3 1.800" strokeWidth="1.600" opacity="0.6" />
    </svg>
  );
}
