import { animate, motion, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { t } from "@/i18n/pt-BR";
import { MARK_PIECES, MARK_VIEWBOX } from "./markPaths";

/** Brand navy from the identity board (#011627). */
const NAVY = "#011627";
const INK = "#eaf1f8";
const EASE = [0.2, 0.8, 0.2, 1] as const;

/** Seconds of each stage. */
const DRAW = 1.25;
const FILL_AT = 1.05;
const SHINE_AT = 1.55;
const PROGRESS_AT = 1.6;
const PROGRESS = 0.95;
const EXPAND_AT = 2.65;
const EXPAND = 0.6;

/** Side edges of the four layer bricks (y in the mark's 512 grid), for the build-plate labels. */
const LAYERS = [
  { y: 172, label: "04" },
  { y: 257, label: "03" },
  { y: 343, label: "02" },
  { y: 429, label: "01" },
];

/**
 * Opening of the app, after the identity board: the mark draws itself in
 * thin lines like a toolpath, fills, catches a shine, a progress line runs,
 * then a hole opens from the middle and shows the app. Any key or click
 * skips it; with reduced motion it only fades.
 */
export function Splash({ onDone }: { onDone: () => void }) {
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const hole = useMotionValue(0);
  const mask = useMotionTemplate`radial-gradient(circle at 50% 46%, transparent ${hole}vmax, #000 calc(${hole}vmax + 1px))`;

  useEffect(() => {
    const total = reduced ? 0.7 : EXPAND_AT;
    const timer = setTimeout(() => setLeaving(true), total * 1000);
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
      const timer = setTimeout(onDone, 250);
      return () => clearTimeout(timer);
    }
    const run = animate(hole, 120, { duration: EXPAND, ease: [0.65, 0, 0.35, 1], onComplete: onDone });
    return () => run.stop();
  }, [leaving, reduced, hole, onDone]);

  const at = (s: number) => (reduced ? 0 : s);

  return (
    <motion.div
      role="presentation"
      aria-hidden="true"
      className="fixed inset-0 z-[100] flex cursor-default flex-col items-center justify-center overflow-hidden select-none"
      style={{ background: NAVY, maskImage: reduced ? undefined : mask, WebkitMaskImage: reduced ? undefined : mask }}
      animate={reduced && leaving ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: 0.25 }}
    >
      <Blueprint at={at} />

      <motion.div
        className="relative flex flex-col items-center"
        animate={leaving && !reduced ? { scale: 1.35, opacity: 0 } : { scale: 1, opacity: 1 }}
        transition={{ duration: EXPAND * 0.9, ease: EASE }}
      >
        <svg viewBox={MARK_VIEWBOX} overflow="visible" className="size-[min(34vh,240px)]">
          <defs>
            <linearGradient id="splash-shine" x1="0" y1="0" x2="1" y2="0.35">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0.85" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <clipPath id="splash-mark">
              {MARK_PIECES.map((p) => (
                <path key={p.id} d={p.d} fillRule="evenodd" />
              ))}
            </clipPath>
          </defs>

          {/* Layer labels on the build plate side, like the construction sheet. */}
          {LAYERS.map(({ y, label }, i) => (
            <motion.g
              key={label}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 0.55, x: 0 }}
              transition={{ delay: at(0.35 + i * 0.12), duration: 0.4, ease: EASE }}
            >
              <line x1={-14} x2={56} y1={y} y2={y} stroke={INK} strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
              <text x={-22} y={y + 4} textAnchor="end" fill={INK} fontSize={15} fontFamily="var(--font-mono)" letterSpacing={1}>
                {`${t.splash.layer} ${label}`}
              </text>
            </motion.g>
          ))}

          {/* Thin toolpath lines draw each piece, then the fill comes in. */}
          {MARK_PIECES.map((p, i) => (
            <motion.path
              key={p.id}
              d={p.d}
              fillRule="evenodd"
              stroke={INK}
              strokeWidth={1.2}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              initial={{ pathLength: reduced ? 1 : 0, fillOpacity: reduced ? 1 : 0, strokeOpacity: 1 }}
              animate={{ pathLength: 1, fillOpacity: 1, strokeOpacity: 0 }}
              transition={{
                pathLength: { delay: at(i * 0.07), duration: at(DRAW - i * 0.05), ease: "easeInOut" },
                fillOpacity: { delay: at(FILL_AT + i * 0.03), duration: at(0.45), ease: EASE },
                strokeOpacity: { delay: at(FILL_AT + 0.3), duration: at(0.4) },
              }}
              style={{ fill: INK }}
            />
          ))}

          {/* Shine sweeping across the filled mark. */}
          {!reduced && (
            <g clipPath="url(#splash-mark)">
              <motion.rect
                y={0}
                width={180}
                height={512}
                fill="url(#splash-shine)"
                initial={{ x: -220 }}
                animate={{ x: 560 }}
                transition={{ delay: SHINE_AT, duration: 0.7, ease: [0.4, 0, 0.2, 1] }}
                style={{ mixBlendMode: "overlay" }}
              />
            </g>
          )}
        </svg>

        <motion.div
          className="mt-7 flex flex-col items-center gap-2"
          initial={{ opacity: 0, y: 10, filter: "blur(6px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ delay: at(1.2), duration: 0.55, ease: EASE }}
        >
          <span className="text-[clamp(2.4rem,7vh,3.6rem)] leading-none font-bold tracking-[-0.045em]" style={{ color: INK }}>
            Brixell
          </span>
          <span className="font-mono text-[11px] tracking-[0.22em] uppercase" style={{ color: INK, opacity: 0.6 }}>
            {t.splash.tagline}
          </span>
        </motion.div>

        <motion.div
          className="mt-8 h-[2px] w-44 overflow-hidden rounded-full"
          style={{ background: "rgb(234 241 248 / 0.14)" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: at(PROGRESS_AT - 0.2), duration: 0.3 }}
        >
          <motion.div
            className="h-full origin-left rounded-full"
            style={{ background: "linear-gradient(90deg, #5b8def, #eaf1f8)" }}
            initial={{ scaleX: reduced ? 1 : 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: at(PROGRESS_AT), duration: at(PROGRESS), ease: [0.6, 0, 0.3, 1] }}
          />
        </motion.div>
      </motion.div>
    </motion.div>
  );
}

/** Faint isometric build-plate grid and corner marks, as on the dark identity sheet. */
function Blueprint({ at }: { at: (s: number) => number }) {
  const corner = "absolute size-5 opacity-40";
  const cross = (
    <svg viewBox="0 0 20 20" className="size-full" fill="none" stroke={INK} strokeWidth={1}>
      <path d="M10 0v20M0 10h20" />
    </svg>
  );
  return (
    <motion.div className="pointer-events-none absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: at(0.6) }}>
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: `repeating-linear-gradient(30deg, ${INK} 0 1px, transparent 1px 44px), repeating-linear-gradient(150deg, ${INK} 0 1px, transparent 1px 44px)`,
          maskImage: "radial-gradient(ellipse 60% 55% at 50% 46%, #000 20%, transparent 75%)",
          WebkitMaskImage: "radial-gradient(ellipse 60% 55% at 50% 46%, #000 20%, transparent 75%)",
        }}
      />
      <span className={`${corner} top-6 left-6`}>{cross}</span>
      <span className={`${corner} top-6 right-6`}>{cross}</span>
      <span className={`${corner} bottom-6 left-6`}>{cross}</span>
      <span className={`${corner} right-6 bottom-6`}>{cross}</span>
      <span className="absolute bottom-7 left-14 font-mono text-[10px] tracking-[0.18em] uppercase" style={{ color: INK, opacity: 0.45 }}>
        {t.splash.footer}
      </span>
    </motion.div>
  );
}
