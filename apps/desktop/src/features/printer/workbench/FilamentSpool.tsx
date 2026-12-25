import { motion } from "motion/react";
import { useId } from "react";
import { BRIXELL_EASE } from "@/lib/motion";
import { useSpoolStyle, type SpoolStyle } from "@/lib/spoolStyle";
import { cn } from "@/lib/utils";
import { rgbCss } from "../mapping";
import { DEFAULT_CAPACITY_GRAMS, spoolFillLevel, type SpoolFillTier } from "./filamentTracker";

export interface FilamentSpoolProps {
  color: [number, number, number];
  material: string;
  loaded: boolean;
  feeding?: boolean;
  rfid?: boolean;
  remainingGrams?: number;
  capacityGrams?: number;
  /** Override global spool style (used for live previews inside Settings). */
  spoolStyle?: SpoolStyle;
  /** Kept for API compatibility; the flat spool has no hover mode. */
  interactive?: boolean;
  size?: number;
  className?: string;
}

const HUB = 17;
const MAX_COIL = 44;

/**
 * Flat 2D filament spool seen from the front. The coil ring grows with the
 * grams left, so the drawing itself tells how full the spool is. Two styles:
 * "perforated" (holes in the flange) and "classic" (solid flange with windows).
 * Pure SVG: no images, no WebGL, cheap enough to draw dozens of times.
 */
export function FilamentSpool({
  color,
  material,
  loaded,
  feeding = false,
  remainingGrams,
  capacityGrams,
  spoolStyle,
  size = 86,
  className,
}: FilamentSpoolProps) {
  const { style: globalStyle } = useSpoolStyle();
  const activeStyle = spoolStyle ?? globalStyle;
  const clipId = useId();
  const fill = rgbCss(color);

  const level =
    loaded && remainingGrams !== undefined
      ? spoolFillLevel(remainingGrams, capacityGrams ?? DEFAULT_CAPACITY_GRAMS)
      : { ratio: loaded ? 1 : 0, tier: (loaded ? "full" : "empty") as SpoolFillTier };
  const tier: SpoolFillTier = loaded ? level.tier : "empty";
  // Even a nearly empty spool keeps a thin visible ring of filament.
  const coilOuter = tier === "empty" ? HUB : HUB + 3 + (MAX_COIL - HUB - 3) * level.ratio;
  const rings: number[] = [];
  for (let r = HUB + 3; r < coilOuter - 1; r += 3.2) rings.push(r);

  const holes = activeStyle === "perforated" ? 8 : 3;

  return (
    <div
      data-fill-tier={tier}
      data-spool-style={activeStyle}
      className={cn("relative shrink-0 select-none", className)}
      style={{ width: size, height: size }}
      title={loaded ? material || undefined : undefined}
      aria-hidden="true"
    >
      <svg viewBox="0 0 100 100" className={cn("size-full", feeding && "motion-safe:animate-[spin_6s_linear_infinite]")}>
        <defs>
          <clipPath id={clipId}>
            {/* The filament winds on when the spool appears and follows the grams after. */}
            <motion.circle cx="50" cy="50" initial={{ r: HUB }} animate={{ r: coilOuter }} transition={{ duration: 0.9, ease: BRIXELL_EASE }} />
          </clipPath>
        </defs>
        {/* Flange */}
        <circle cx="50" cy="50" r="48" className="fill-muted" />
        <circle cx="50" cy="50" r="48" fill="none" className="stroke-foreground/10" strokeWidth="1" />
        {Array.from({ length: holes }, (_, i) => {
          const a = (i / holes) * Math.PI * 2 - Math.PI / 2;
          if (activeStyle === "perforated") {
            return <circle key={i} cx={50 + Math.cos(a) * 39} cy={50 + Math.sin(a) * 39} r="4.2" className="fill-background/80" />;
          }
          const span = 0.62;
          const p = (ang: number, r: number) => `${50 + Math.cos(ang) * r} ${50 + Math.sin(ang) * r}`;
          return (
            <path
              key={i}
              d={`M ${p(a - span / 2, 24)} L ${p(a - span / 2, 43)} A 43 43 0 0 1 ${p(a + span / 2, 43)} L ${p(a + span / 2, 24)} A 24 24 0 0 0 ${p(a - span / 2, 24)} Z`}
              className="fill-background/70"
            />
          );
        })}
        {/* Filament coil */}
        {tier !== "empty" && (
          <g clipPath={`url(#${clipId})`}>
            <circle cx="50" cy="50" r={coilOuter} fill={fill} />
            {rings.map((r) => (
              <circle key={r} cx="50" cy="50" r={r} fill="none" stroke="black" strokeOpacity="0.12" strokeWidth="0.8" />
            ))}
            <circle cx="50" cy="50" r={coilOuter - 0.6} fill="none" stroke="white" strokeOpacity="0.25" strokeWidth="1.2" />
          </g>
        )}
        {/* Edge of the coil, so white filament still reads on a light flange */}
        {tier !== "empty" && <circle cx="50" cy="50" r={coilOuter} fill="none" stroke="black" strokeOpacity="0.18" strokeWidth="1" />}
        {/* Hub */}
        <circle cx="50" cy="50" r={HUB} className="fill-muted" />
        <circle cx="50" cy="50" r={HUB} fill="none" className="stroke-foreground/15" strokeWidth="1" />
        <circle cx="50" cy="50" r="7" className="fill-background" />
        {/* Loose end, only while feeding */}
        {feeding && tier !== "empty" && <circle cx={50} cy={50 - coilOuter + 1.5} r="2" fill="white" fillOpacity="0.85" />}
      </svg>
      {!loaded && <span className="absolute inset-0 rounded-full border border-dashed border-foreground/25" />}
    </div>
  );
}
