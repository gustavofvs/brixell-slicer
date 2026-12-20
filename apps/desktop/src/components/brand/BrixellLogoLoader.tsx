import { motion, useReducedMotion } from "motion/react";
import { useId } from "react";
import { ShimmerText } from "@/components/ui/LoadingIndicator";
import { BRIXELL_SWEEP } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { MARK_PIECES, MARK_VIEWBOX } from "./markPaths";

const BED_Y = 484;
const TOP_Y = 28;
const FULL_HEIGHT = BED_Y - TOP_Y;

/**
 * Reusable Brixell logo loading indicator inspired by Splash.tsx:
 * soft outline filled smoothly from the bottom up with a rising glow band.
 */
export function BrixellLogoLoader({
  size = 56,
  label,
  className,
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  const reduced = Boolean(useReducedMotion());
  const uid = useId().replace(/:/g, "");
  const markClipId = `brixell-loader-mark-${uid}`;
  const fillClipId = `brixell-loader-fill-${uid}`;
  const glowGradId = `brixell-loader-glow-${uid}`;

  return (
    <div role="status" aria-live="polite" className={cn("inline-flex flex-col items-center justify-center gap-3 text-foreground", className)}>
      <svg viewBox={MARK_VIEWBOX} width={size} height={size} fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <clipPath id={markClipId}>
            {MARK_PIECES.map((piece) => (
              <path key={piece.id} d={piece.d} fillRule="evenodd" />
            ))}
          </clipPath>
          <clipPath id={fillClipId}>
            {reduced ? (
              <rect x={-20} y={TOP_Y} width={552} height={FULL_HEIGHT} />
            ) : (
              <motion.rect
                x={-20}
                width={552}
                initial={{ y: BED_Y, height: 0 }}
                animate={{ y: [BED_Y, TOP_Y, TOP_Y], height: [0, FULL_HEIGHT, FULL_HEIGHT] }}
                transition={{
                  duration: 1.55,
                  times: [0, 0.82, 1],
                  ease: BRIXELL_SWEEP,
                  repeat: Infinity,
                  repeatDelay: 0.28,
                }}
              />
            )}
          </clipPath>
          <linearGradient id={glowGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="0.3" stopColor="#ffffff" stopOpacity="0.9" />
            <stop offset="0.58" stopColor="var(--primary)" stopOpacity="0.65" />
            <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {MARK_PIECES.map((piece) => (
          <path
            key={`outline-${piece.id}`}
            d={piece.d}
            stroke="currentColor"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.14}
          />
        ))}

        <g clipPath={`url(#${fillClipId})`} opacity={reduced ? 0.65 : 1}>
          {MARK_PIECES.map((piece) => (
            <path key={`fill-${piece.id}`} d={piece.d} fill="currentColor" fillRule="evenodd" />
          ))}
        </g>

        {!reduced && (
          <g clipPath={`url(#${markClipId})`}>
            <motion.rect
              x={0}
              width={512}
              height={84}
              fill={`url(#${glowGradId})`}
              initial={{ y: BED_Y, opacity: 0 }}
              animate={{ y: [BED_Y, TOP_Y - 24], opacity: [0, 1, 1, 0] }}
              transition={{
                duration: 1.55,
                times: [0, 0.14, 0.82, 1],
                ease: BRIXELL_SWEEP,
                repeat: Infinity,
                repeatDelay: 0.28,
              }}
            />
          </g>
        )}
      </svg>

      {label && <ShimmerText className="text-sm tracking-tight">{label}</ShimmerText>}
    </div>
  );
}
