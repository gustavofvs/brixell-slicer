import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import { animate, motion, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { t } from "@/i18n/pt-BR";
import { MARK_PIECES, MARK_VIEWBOX } from "./markPaths";

/** Brand navy from the identity board (#011627). */
const NAVY = "#011627";
const INK = "#eaf1f8";
/** The nozzle light: the app's primary blue, brightened for the dark backdrop. */
const GLOW = "#6ea0ff";
const EASE = [0.2, 0.8, 0.2, 1] as const;
const DISPLAY = '"Geist Variable", var(--font-sans)';
const MONO = '"Geist Mono Variable", var(--font-mono)';

/** Seconds of each stage. */
const DRAW = 1.15;
const PRINT_AT = 0.85;
const PRINT = 1.05;
const SHINE_AT = 1.95;
const WORD_AT = 1.65;
const EXPAND_AT = 2.9;
const EXPAND = 0.75;

/** Mark bounds in its 512 grid: the "print" fills from the bed (bottom) up. */
const BED_Y = 480;
const TOP_Y = 32;

/** Side edges of the four layer bricks (y in the mark's 512 grid). */
const LAYERS = [
  { y: 172, label: "04" },
  { y: 257, label: "03" },
  { y: 343, label: "02" },
  { y: 429, label: "01" },
];

/**
 * Opening of the app, after the identity board. The mark is traced in thin
 * glowing lines like a toolpath, then printed from the bed up behind a
 * nozzle-light scan line, catches a shine while the name types in letter by
 * letter, and finally rushes toward the viewer as a hole opens onto the app.
 * Any key or click skips it; with reduced motion it only fades.
 */
export function Splash({ onDone }: { onDone: () => void }) {
  const reduced = useReducedMotion();
  const [leaving, setLeaving] = useState(false);
  const hole = useMotionValue(0);
  const mask = useMotionTemplate`radial-gradient(circle at 50% 44%, transparent ${hole}vmax, #000 calc(${hole}vmax + 0.6vmax))`;

  useEffect(() => {
    const timer = setTimeout(() => setLeaving(true), (reduced ? 0.7 : EXPAND_AT) * 1000);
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
    const run = animate(hole, 130, { duration: EXPAND, delay: 0.08, ease: [0.7, 0, 0.3, 1], onComplete: onDone });
    return () => run.stop();
  }, [leaving, reduced, hole, onDone]);

  const at = (s: number) => (reduced ? 0 : s);

  return (
    <motion.div
      role="presentation"
      aria-hidden="true"
      className="fixed inset-0 z-[100] flex cursor-default flex-col items-center justify-center overflow-hidden select-none"
      style={{ background: NAVY, maskImage: reduced || !leaving ? undefined : mask, WebkitMaskImage: reduced || !leaving ? undefined : mask }}
      animate={reduced && leaving ? { opacity: 0 } : { opacity: 1 }}
      transition={{ duration: 0.25 }}
    >
      <Backdrop at={at} />

      <motion.div
        className="relative flex flex-col items-center"
        animate={leaving && !reduced ? { scale: 2.4, opacity: 0, filter: "blur(10px)" } : { scale: 1, opacity: 1, filter: "blur(0px)" }}
        transition={{ duration: EXPAND, ease: [0.7, 0, 0.3, 1] }}
      >
        <svg viewBox={MARK_VIEWBOX} overflow="visible" className="size-[min(36vh,260px)]">
          <defs>
            <filter id="splash-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient id="splash-shine" x1="0" y1="0" x2="1" y2="0.4">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0.95" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <clipPath id="splash-mark">
              {MARK_PIECES.map((p) => (
                <path key={p.id} d={p.d} fillRule="evenodd" />
              ))}
            </clipPath>
            {/* What has been "printed" so far: grows from the bed up. */}
            <clipPath id="splash-printed">
              <motion.rect
                x={-40}
                width={600}
                initial={{ y: reduced ? TOP_Y : BED_Y, height: reduced ? BED_Y - TOP_Y : 0 }}
                animate={{ y: TOP_Y, height: BED_Y - TOP_Y }}
                transition={{ delay: at(PRINT_AT), duration: at(PRINT), ease: [0.45, 0, 0.25, 1] }}
              />
            </clipPath>
          </defs>

          {/* Soft halo that swells once the print is done. */}
          {!reduced && (
            <motion.ellipse
              cx={256}
              cy={270}
              rx={230}
              ry={230}
              fill={GLOW}
              filter="url(#splash-glow)"
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: [0, 0.16, 0.07], scale: [0.6, 1.05, 1] }}
              transition={{ delay: SHINE_AT - 0.15, duration: 1.1, ease: EASE }}
              style={{ transformOrigin: "256px 270px", filter: "blur(40px)" }}
            />
          )}

          {/* Layer labels by the bricks, like the construction sheet. */}
          {LAYERS.map(({ y, label }, i) => (
            <motion.g
              key={label}
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 0.5, x: 0 }}
              transition={{ delay: at(0.3 + (3 - i) * 0.1), duration: 0.45, ease: EASE }}
            >
              <line x1={-10} x2={58} y1={y} y2={y} stroke={INK} strokeWidth={1} strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />
              <text x={-20} y={y + 4} textAnchor="end" fill={INK} fontSize={13} fontFamily={MONO} fontWeight={500} letterSpacing={2.5}>
                {`${t.splash.layer} ${label}`}
              </text>
            </motion.g>
          ))}

          {/* 1. Toolpath: thin glowing outlines trace every piece. */}
          <g filter={reduced ? undefined : "url(#splash-glow)"}>
            {MARK_PIECES.map((p, i) => (
              <motion.path
                key={p.id}
                d={p.d}
                fill="none"
                stroke={GLOW}
                strokeWidth={1.3}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
                initial={{ pathLength: reduced ? 1 : 0, opacity: reduced ? 0 : 1 }}
                animate={{ pathLength: 1, opacity: [1, 1, 0] }}
                transition={{
                  pathLength: { delay: at(i * 0.06), duration: at(DRAW - i * 0.04), ease: [0.6, 0, 0.3, 1] },
                  opacity: { delay: at(PRINT_AT + PRINT - 0.2), duration: at(0.5), times: [0, 0.2, 1] },
                }}
              />
            ))}
          </g>

          {/* 2. Print: the solid mark rises from the bed. */}
          <g clipPath="url(#splash-printed)">
            {MARK_PIECES.map((p) => (
              <path key={p.id} d={p.d} fillRule="evenodd" fill={INK} />
            ))}
          </g>

          {/* The nozzle line riding the top of the print. */}
          {!reduced && (
            <motion.g
              initial={{ y: BED_Y, opacity: 0 }}
              animate={{ y: TOP_Y, opacity: [0, 1, 1, 0] }}
              transition={{
                y: { delay: PRINT_AT, duration: PRINT, ease: [0.45, 0, 0.25, 1] },
                opacity: { delay: PRINT_AT, duration: PRINT + 0.15, times: [0, 0.08, 0.85, 1] },
              }}
            >
              <line x1={40} x2={472} y1={0} y2={0} stroke={GLOW} strokeWidth={2} vectorEffect="non-scaling-stroke" filter="url(#splash-glow)" />
              <line x1={40} x2={472} y1={0} y2={0} stroke="#fff" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
            </motion.g>
          )}

          {/* 3. Shine across the finished mark. */}
          {!reduced && (
            <g clipPath="url(#splash-mark)">
              <motion.rect
                y={0}
                width={150}
                height={512}
                fill="url(#splash-shine)"
                initial={{ x: -240 }}
                animate={{ x: 600 }}
                transition={{ delay: SHINE_AT, duration: 0.8, ease: [0.4, 0, 0.2, 1] }}
                style={{ mixBlendMode: "soft-light" }}
              />
            </g>
          )}
        </svg>

        <Wordmark at={at} />
      </motion.div>
    </motion.div>
  );
}

/** "Brixell" typed in letter by letter, then the tagline. */
function Wordmark({ at }: { at: (s: number) => number }) {
  return (
    <div className="mt-8 flex flex-col items-center gap-3">
      <span
        className="flex text-[clamp(2.6rem,7.4vh,4rem)] leading-none"
        style={{ fontFamily: DISPLAY, fontWeight: 720, letterSpacing: "-0.055em", color: INK, fontFeatureSettings: '"ss01", "cv11"' }}
      >
        {"Brixell".split("").map((ch, i) => (
          <motion.span
            key={i}
            className="inline-block"
            initial={{ opacity: 0, y: "0.35em", filter: "blur(8px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ delay: at(WORD_AT + i * 0.045), duration: at(0.55), ease: EASE }}
          >
            {ch}
          </motion.span>
        ))}
      </span>
      <motion.span
        className="text-[11px] uppercase"
        style={{ fontFamily: MONO, fontWeight: 450, color: INK }}
        initial={{ opacity: 0, letterSpacing: "0.5em" }}
        animate={{ opacity: 0.58, letterSpacing: "0.26em" }}
        transition={{ delay: at(WORD_AT + 0.35), duration: at(0.8), ease: EASE }}
      >
        {t.splash.tagline}
      </motion.span>
    </div>
  );
}

/** Isometric build-plate grid, corner marks and footer, as on the dark identity sheet. */
function Backdrop({ at }: { at: (s: number) => number }) {
  const corner = "absolute size-5 opacity-35";
  const cross = (
    <svg viewBox="0 0 20 20" className="size-full" fill="none" stroke={INK} strokeWidth={1}>
      <path d="M10 0v20M0 10h20" />
    </svg>
  );
  return (
    <motion.div className="pointer-events-none absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: at(0.7) }}>
      <motion.div
        className="absolute inset-0"
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: 0.07, scale: 1 }}
        transition={{ duration: at(1.6), ease: EASE }}
        style={{
          backgroundImage: `repeating-linear-gradient(30deg, ${INK} 0 1px, transparent 1px 44px), repeating-linear-gradient(150deg, ${INK} 0 1px, transparent 1px 44px)`,
          maskImage: "radial-gradient(ellipse 58% 52% at 50% 44%, #000 15%, transparent 72%)",
          WebkitMaskImage: "radial-gradient(ellipse 58% 52% at 50% 44%, #000 15%, transparent 72%)",
        }}
      />
      <span className={`${corner} top-6 left-6`}>{cross}</span>
      <span className={`${corner} top-6 right-6`}>{cross}</span>
      <span className={`${corner} bottom-6 left-6`}>{cross}</span>
      <span className={`${corner} right-6 bottom-6`}>{cross}</span>
      <span className="absolute bottom-7 left-14 text-[10px] uppercase" style={{ fontFamily: MONO, letterSpacing: "0.2em", color: INK, opacity: 0.4 }}>
        {t.splash.footer}
      </span>
    </motion.div>
  );
}
