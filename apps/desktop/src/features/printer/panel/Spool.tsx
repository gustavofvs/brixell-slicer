import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { rgbCss } from "./live";

interface SpoolProps {
  color: [number, number, number];
  loaded: boolean;
  /** Feeding the printer now: the spool turns and the strand moves. */
  active: boolean;
  /** Box is drying: warm glow around the spool. */
  drying?: boolean;
  size?: number;
}

const shade = ([r, g, b]: [number, number, number], k: number) =>
  `rgb(${Math.round(r * k)} ${Math.round(g * k)} ${Math.round(b * k)})`;
const tint = ([r, g, b]: [number, number, number], k: number) =>
  `rgb(${Math.round(r + (255 - r) * k)} ${Math.round(g + (255 - g) * k)} ${Math.round(b + (255 - b) * k)})`;

/** A filament spool seen from the front, drawn in its real colour. */
export function Spool({ color, loaded, active, drying = false, size = 96 }: SpoolProps) {
  const id = useId().replace(/:/g, "");
  const still = useReducedMotion();
  const turning = active && loaded && !still;
  const windings = [30, 33.5, 37, 40.5];

  return (
    <div className="relative" style={{ width: size, height: size + 18 }}>
      {/* Strand rising to the head while this slot feeds. */}
      {active && loaded && (
        <svg className="absolute left-1/2 top-0 -translate-x-1/2" width="6" height="22" viewBox="0 0 6 22" aria-hidden="true">
          <line x1="3" y1="0" x2="3" y2="22" stroke={rgbCss(color)} strokeWidth="2.5" strokeLinecap="round" />
          {!still && (
            <motion.line
              x1="3"
              y1="0"
              x2="3"
              y2="22"
              stroke="white"
              strokeOpacity="0.55"
              strokeWidth="2.5"
              strokeDasharray="2 5"
              animate={{ strokeDashoffset: [0, -14] }}
              transition={{ duration: 0.8, ease: "linear", repeat: Infinity }}
            />
          )}
        </svg>
      )}
      <motion.svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        className="absolute bottom-0 left-0"
        animate={turning ? { rotate: -360 } : { rotate: 0 }}
        transition={turning ? { duration: 6, ease: "linear", repeat: Infinity } : { duration: 0.6 }}
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`f-${id}`} cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor={tint(color, 0.35)} />
            <stop offset="55%" stopColor={rgbCss(color)} />
            <stop offset="100%" stopColor={shade(color, 0.55)} />
          </radialGradient>
          <radialGradient id={`r-${id}`} cx="50%" cy="50%" r="50%">
            <stop offset="80%" stopColor="rgb(255 255 255 / 0.10)" />
            <stop offset="100%" stopColor="rgb(255 255 255 / 0.28)" />
          </radialGradient>
          <radialGradient id={`g-${id}`} cx="50%" cy="50%" r="50%">
            <stop offset="60%" stopColor="rgb(251 146 60 / 0)" />
            <stop offset="100%" stopColor="rgb(251 146 60 / 0.55)" />
          </radialGradient>
        </defs>

        {drying && <circle cx="50" cy="50" r="50" fill={`url(#g-${id})`} />}

        {/* Flange: smoky plastic disc. */}
        <circle cx="50" cy="50" r="46" fill={`url(#r-${id})`} stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.5" />

        {loaded ? (
          <>
            <circle cx="50" cy="50" r="42" fill={`url(#f-${id})`} />
            {windings.map((r) => (
              <circle key={r} cx="50" cy="50" r={r} fill="none" stroke={shade(color, 0.7)} strokeOpacity="0.45" strokeWidth="0.6" />
            ))}
            {/* Light catching the wound filament. */}
            <path d="M 22 34 A 32 32 0 0 1 48 16" fill="none" stroke="white" strokeOpacity="0.35" strokeWidth="2.2" strokeLinecap="round" />
            {/* Loose end, so the turning shows. */}
            <path d="M 50 8 q 6 2 9 6" fill="none" stroke={shade(color, 0.8)} strokeWidth="1.6" strokeLinecap="round" />
          </>
        ) : (
          <circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" strokeDasharray="3 4" />
        )}

        {/* Hub with three windows. */}
        <circle cx="50" cy="50" r="22" className="fill-card" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.2" />
        {[0, 120, 240].map((a) => (
          <path
            key={a}
            d="M 50 33 A 17 17 0 0 1 63.5 40 L 56 45 A 8 8 0 0 0 50 42 Z"
            transform={`rotate(${a} 50 50)`}
            className="fill-muted"
            stroke="currentColor"
            strokeOpacity="0.2"
            strokeWidth="0.8"
          />
        ))}
        <circle cx="50" cy="50" r="6" className="fill-background" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" />
      </motion.svg>
    </div>
  );
}
