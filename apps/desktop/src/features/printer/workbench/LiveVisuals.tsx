import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { BRIXELL_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** A number that rolls to its new value instead of jumping. Counts up from zero when it first appears. */
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const reduce = useReducedMotion();
  const spring = useSpring(reduce ? value : 0, { stiffness: 80, damping: 18, mass: 0.8 });
  const text = useTransform(spring, (v) => String(Math.round(v)));
  useEffect(() => {
    if (reduce) spring.jump(value);
    else spring.set(value);
  }, [value, reduce, spring]);
  return <motion.span className={cn("tabular-nums", className)}>{text}</motion.span>;
}

type Heat = "off" | "heating" | "ready";

export function heatState(current: number | null, target: number | null | undefined): Heat {
  if (!target || current === null) return "off";
  return Math.abs(current - target) <= 3 ? "ready" : "heating";
}

const ARC = 270;
const R = 40;
const LEN = 2 * Math.PI * R * (ARC / 360);

/**
 * A round gauge for one heater: the arc fills toward the reading, a tick marks the target,
 * and the arc turns from blue (heating) to green (at target). Plain SVG, animated with motion.
 */
export function TempDial({
  label,
  current,
  target,
  max,
  sub,
  mark,
}: {
  label: string;
  current: number | null;
  target: number | null | undefined;
  max: number;
  /** Line under the label, like the target. */
  sub: string;
  mark?: string;
}) {
  const heat = heatState(current, target);
  const frac = current === null ? 0 : Math.max(0, Math.min(1, current / max));
  const targetFrac = target ? Math.max(0, Math.min(1, target / max)) : null;
  // The arc starts at the bottom left (135°) and runs clockwise 270°.
  const tickAngle = targetFrac === null ? 0 : ((135 + ARC * targetFrac) * Math.PI) / 180;
  const color = heat === "ready" ? "var(--success)" : heat === "heating" ? "var(--primary)" : "var(--muted-foreground)";

  return (
    <div className="flex flex-col items-center text-center">
      <div className="relative size-[112px]">
        <svg viewBox="0 0 100 100" className="size-full" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            className="stroke-muted"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${LEN} 999`}
            transform="rotate(135 50 50)"
          />
          <motion.circle
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke={color}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${LEN} 999`}
            transform="rotate(135 50 50)"
            initial={{ strokeDashoffset: LEN }}
            animate={{ strokeDashoffset: LEN * (1 - frac), stroke: color }}
            transition={{ duration: 1.1, ease: BRIXELL_EASE }}
            style={{ filter: heat === "off" ? undefined : `drop-shadow(0 0 6px color-mix(in srgb, ${color} 55%, transparent))` }}
          />
          {targetFrac !== null && (
            <motion.line
              x1={50 + Math.cos(tickAngle) * (R - 7)}
              y1={50 + Math.sin(tickAngle) * (R - 7)}
              x2={50 + Math.cos(tickAngle) * (R + 7)}
              y2={50 + Math.sin(tickAngle) * (R + 7)}
              className="stroke-foreground"
              strokeWidth="2"
              strokeLinecap="round"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.85 }}
              transition={{ delay: 0.6, duration: 0.3 }}
            />
          )}
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center pt-1">
          <span className="font-num text-[1.35rem] leading-none font-medium tracking-[-0.04em]">
            {current === null ? "—" : <AnimatedNumber value={current} />}
            {current !== null && <span className="text-sm text-muted-foreground">°</span>}
          </span>
          {heat === "heating" && <span className="mt-1 size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />}
        </span>
      </div>
      <span className="-mt-2 flex items-baseline gap-1.5 text-sm">
        {label}
        {mark && <span className="text-xs font-medium text-primary">{mark}</span>}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">{sub}</span>
    </div>
  );
}

/**
 * The job drawn as it is being built: the part's picture fills in color from the plate up to the
 * current progress, with the nozzle sweeping along the layer it is on. Without a picture, a stack
 * of layers in the filament color does the same.
 */
export function PrintStage({
  progress,
  imageUrl,
  color,
  state,
  className,
}: {
  progress: number;
  imageUrl?: string | null;
  color: string;
  state: "printing" | "paused" | "preparing";
  className?: string;
}) {
  const reduce = useReducedMotion();
  const p = Math.max(0, Math.min(100, progress));
  const moving = state === "printing" && !reduce;
  const LAYERS = 26;
  const done = Math.round((p / 100) * LAYERS);
  // Layer widths of a simple vase, widest at the shoulder.
  const width = (i: number) => 52 + Math.sin((i / (LAYERS - 1)) * Math.PI * 0.85 + 0.25) * 30;
  const lineColor = state === "paused" ? "#f59e0b" : color;

  return (
    <div className={cn("relative overflow-hidden rounded-2xl bg-muted/60", className)} aria-hidden="true">
      {/* Soft glow of the filament under the part */}
      <div
        className="absolute inset-x-0 bottom-0 h-2/3 opacity-40"
        style={{ background: `radial-gradient(50% 60% at 50% 100%, color-mix(in srgb, ${color} 45%, transparent), transparent)` }}
      />
      {/* Plate dots */}
      <div className="absolute inset-0 opacity-50 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px]" />
      <div className="absolute bottom-[9%] left-1/2 aspect-[6/1] h-[5%] max-w-[90%] -translate-x-1/2 rounded-full bg-foreground/12 [box-shadow:0_6px_18px_rgb(0_0_0/0.25)]" />

      <div className="absolute top-[10%] bottom-[13%] left-1/2 aspect-[4/5] max-w-[84%] -translate-x-1/2">
        {imageUrl ? (
          <>
            <img src={imageUrl} alt="" draggable={false} className="absolute inset-0 size-full object-contain opacity-25 grayscale" />
            <motion.img
              src={imageUrl}
              alt=""
              draggable={false}
              className="absolute inset-0 size-full object-contain"
              initial={{ clipPath: "inset(100% 0 0 0)" }}
              animate={{ clipPath: `inset(${100 - p}% 0 0 0)` }}
              transition={{ duration: 1.2, ease: BRIXELL_EASE }}
            />
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col-reverse items-center justify-start">
            {Array.from({ length: LAYERS }, (_, i) => {
              const built = i < done;
              return (
                <motion.span
                  key={i}
                  className={cn(
                    "block shrink-0 rounded-[3px]",
                    !built && "rounded-none border-x border-dashed border-foreground/20",
                    !built && i === LAYERS - 1 && "border-t",
                  )}
                  style={{
                    width: `${width(i)}%`,
                    height: `${100 / LAYERS}%`,
                    backgroundColor: built ? color : "transparent",
                    // Light from the left, so the stack reads as a round part.
                    boxShadow: built ? "inset 0 -1px 0 rgb(0 0 0 / 0.2)" : undefined,
                    backgroundImage: built
                      ? "linear-gradient(90deg, rgb(0 0 0 / 0.22), rgb(255 255 255 / 0.18) 38%, transparent 60%, rgb(0 0 0 / 0.28))"
                      : undefined,
                  }}
                  initial={built ? { opacity: 0, scaleX: 0.4 } : false}
                  animate={{ opacity: built ? (i === done - 1 ? 1 : 0.92) : 1, scaleX: 1 }}
                  transition={{ delay: built ? i * 0.035 : 0, duration: 0.35, ease: BRIXELL_EASE }}
                />
              );
            })}
          </div>
        )}

        {/* Current layer line and the nozzle riding it */}
        {state !== "preparing" && (
          <motion.div
            className="absolute inset-x-0"
            initial={{ bottom: "0%" }}
            animate={{ bottom: `${p}%` }}
            transition={{ duration: 1.2, ease: BRIXELL_EASE }}
          >
            <div
              className="h-px w-full"
              style={{ background: `linear-gradient(90deg, transparent, ${lineColor}, transparent)`, boxShadow: `0 0 10px ${lineColor}` }}
            />
            <motion.div
              className="absolute bottom-0 -ml-3.5 flex flex-col items-center"
              animate={moving ? { left: ["18%", "82%", "18%"] } : { left: "50%" }}
              transition={moving ? { duration: 3.2, repeat: Infinity, ease: "easeInOut" } : { duration: 0.4 }}
            >
              <span className="h-4 w-7 rounded-t-md bg-foreground/85 shadow-md" />
              <span className="h-2 w-3 [clip-path:polygon(0_0,100%_0,65%_100%,35%_100%)] bg-foreground/80" />
              <span className="size-1.5 rounded-full" style={{ backgroundColor: lineColor, boxShadow: `0 0 8px ${lineColor}` }} />
            </motion.div>
          </motion.div>
        )}
        {state === "preparing" && (
          <div className="absolute inset-x-0 bottom-0 flex justify-center">
            <span className="size-2 rounded-full bg-primary shadow-[0_0_12px_var(--primary)] motion-safe:animate-pulse" />
          </div>
        )}
      </div>
    </div>
  );
}
