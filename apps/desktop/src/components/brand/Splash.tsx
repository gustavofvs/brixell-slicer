import { animate, motion, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { MARK_PIECES, MARK_VIEWBOX } from "./markPaths";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;

const BED_Y = 480;
const TOP_Y = 32;

const FILL_AT_S = 0.82;
const FILL_DURATION_S = 0.8;
const SHINE_AT_S = 1.5;
const SHINE_DURATION_S = 0.65;
const EXPAND_AT_MS = 2220;
const EXPAND_DURATION_S = 0.7;
const EXPAND_DELAY_S = 0.06;

const REDUCED_HOLD_MS = 450;
const REDUCED_EXIT_S = 0.22;

const TRACE_TIMING: Record<string, { delayMs: number; durationMs: number }> = {
  front: { delayMs: 0, durationMs: 920 },
  top: { delayMs: 60, durationMs: 620 },
  "upper-tab": { delayMs: 150, durationMs: 560 },
  "lower-tab": { delayMs: 210, durationMs: 560 },
  "front-brick": { delayMs: 265, durationMs: 420 },
  "brick-4": { delayMs: 310, durationMs: 400 },
  "brick-3": { delayMs: 350, durationMs: 380 },
  "brick-2": { delayMs: 385, durationMs: 360 },
  "brick-1": { delayMs: 410, durationMs: 340 },
};

/**
 * Opening splash overlay over the app's default background: traces the Brixell
 * mark outline smoothly, fills it from the bottom up with a rising glow band,
 * sweeps an upward brilliance across the filled mark, and expands open into the
 * workspace. Any key or click skips it; reduced motion fades gently.
 */
export function Splash({ onDone }: { onDone: () => void }) {
  const reduced = Boolean(useReducedMotion());
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);
  const hole = useMotionValue(0);
  const mask = useMotionTemplate`radial-gradient(circle at 50% 50%, transparent ${hole}vmax, #000 calc(${hole}vmax + 2vmax))`;

  const finish = useCallback(() => {
    if (!doneRef.current) {
      doneRef.current = true;
      onDone();
    }
  }, [onDone]);

  useEffect(() => {
    const timer = setTimeout(() => setLeaving(true), reduced ? REDUCED_HOLD_MS : EXPAND_AT_MS);
    const skip = () => setLeaving(true);
    window.addEventListener("keydown", skip);
    window.addEventListener("pointerdown", skip);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [reduced]);

  useEffect(() => {
    if (!leaving) return;
    if (reduced) {
      const timer = setTimeout(finish, REDUCED_EXIT_S * 1000);
      return () => clearTimeout(timer);
    }
    const controls = animate(hole, 135, {
      duration: EXPAND_DURATION_S,
      delay: EXPAND_DELAY_S,
      ease: EASE_IN_OUT,
      onComplete: finish,
    });
    const timer = setTimeout(finish, (EXPAND_DURATION_S + EXPAND_DELAY_S + 0.08) * 1000);
    return () => {
      controls.stop();
      clearTimeout(timer);
    };
  }, [leaving, reduced, hole, finish]);

  return (
    <motion.div
      role="presentation"
      aria-hidden="true"
      className="fixed inset-0 z-[100] flex cursor-default items-center justify-center overflow-hidden bg-background text-foreground select-none"
      style={{
        maskImage: reduced || !leaving ? undefined : mask,
        WebkitMaskImage: reduced || !leaving ? undefined : mask,
      }}
      initial={{ opacity: 1 }}
      animate={reduced && leaving ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: REDUCED_EXIT_S, ease: EASE_OUT }}
    >
      <motion.div
        className="flex items-center justify-center"
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
        animate={
          leaving
            ? reduced
              ? { opacity: 0 }
              : { scale: 2.6, opacity: 0, filter: "blur(8px)" }
            : { opacity: 1, scale: 1, filter: "blur(0px)" }
        }
        transition={{
          duration: leaving ? (reduced ? REDUCED_EXIT_S : 0.65) : 0.35,
          ease: leaving && !reduced ? EASE_IN_OUT : EASE_OUT,
        }}
      >
        <svg viewBox={MARK_VIEWBOX} className="size-[min(30vh,200px)]" fill="none">
          <defs>
            <clipPath id="splash-mark">
              {MARK_PIECES.map((piece) => (
                <path key={piece.id} d={piece.d} fillRule="evenodd" />
              ))}
            </clipPath>
            <clipPath id="splash-fill-clip">
              <motion.rect
                x={-20}
                width={552}
                initial={{
                  y: reduced ? TOP_Y - 4 : BED_Y + 4,
                  height: reduced ? BED_Y - TOP_Y + 8 : 0,
                }}
                animate={{ y: TOP_Y - 4, height: BED_Y - TOP_Y + 8 }}
                transition={{
                  delay: reduced ? 0 : FILL_AT_S,
                  duration: reduced ? 0 : FILL_DURATION_S,
                  ease: EASE_IN_OUT,
                }}
              />
            </clipPath>
            <linearGradient id="splash-rise-glow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="0.22" stopColor="#ffffff" stopOpacity="0.92" />
              <stop offset="0.52" stopColor="var(--primary)" stopOpacity="0.55" />
              <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="splash-shine-up" x1="0.2" y1="1" x2="0.8" y2="0">
              <stop offset="0" stopColor="var(--primary)" stopOpacity="0" />
              <stop offset="0.32" stopColor="var(--primary)" stopOpacity="0.48" />
              <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.9" />
              <stop offset="0.68" stopColor="var(--primary)" stopOpacity="0.48" />
              <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>

          {!reduced &&
            MARK_PIECES.map((piece) => (
              <path
                key={`anchor-${piece.id}`}
                d={piece.d}
                stroke="currentColor"
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.07}
              />
            ))}

          {!reduced && (
            <motion.g
              initial={{ opacity: 1 }}
              animate={{ opacity: 0 }}
              transition={{ delay: 1.42, duration: 0.3, ease: EASE_OUT }}
            >
              {MARK_PIECES.map((piece) => {
                const timing = TRACE_TIMING[piece.id] ?? { delayMs: 0, durationMs: 900 };
                const traceStyle = {
                  ["--trace-delay" as string]: `${timing.delayMs}ms`,
                  ["--trace-duration" as string]: `${timing.durationMs}ms`,
                } as CSSProperties;

                return (
                  <path
                    key={piece.id}
                    d={piece.d}
                    pathLength={1}
                    stroke="currentColor"
                    strokeWidth={1.75}
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="splash-trace-path"
                    style={traceStyle}
                  />
                );
              })}
            </motion.g>
          )}

          <g clipPath="url(#splash-fill-clip)">
            {MARK_PIECES.map((piece) => (
              <path key={`fill-${piece.id}`} d={piece.d} fill="currentColor" fillRule="evenodd" />
            ))}
          </g>

          {!reduced && (
            <g clipPath="url(#splash-mark)">
              <motion.rect
                x={0}
                width={512}
                height={76}
                fill="url(#splash-rise-glow)"
                initial={{ y: BED_Y - 12, opacity: 0 }}
                animate={{ y: TOP_Y - 22, opacity: [0, 1, 1, 0] }}
                transition={{
                  y: { delay: FILL_AT_S, duration: FILL_DURATION_S, ease: EASE_IN_OUT },
                  opacity: {
                    delay: FILL_AT_S,
                    duration: FILL_DURATION_S,
                    times: [0, 0.14, 0.84, 1],
                  },
                }}
              />
              <motion.rect
                x={-40}
                width={592}
                height={190}
                fill="url(#splash-shine-up)"
                initial={{ y: 540, opacity: 0 }}
                animate={{ y: -230, opacity: [0, 1, 1, 0] }}
                transition={{
                  y: { delay: SHINE_AT_S, duration: SHINE_DURATION_S, ease: EASE_OUT },
                  opacity: {
                    delay: SHINE_AT_S,
                    duration: SHINE_DURATION_S,
                    times: [0, 0.15, 0.85, 1],
                  },
                }}
              />
            </g>
          )}
        </svg>
      </motion.div>
    </motion.div>
  );
}
