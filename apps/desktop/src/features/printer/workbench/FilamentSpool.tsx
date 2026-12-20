import { motion } from "motion/react";
import { useId } from "react";
import { cn } from "@/lib/utils";
import { rgbCss } from "../mapping";

export interface FilamentSpoolProps {
  color: [number, number, number];
  material: string;
  loaded: boolean;
  feeding?: boolean;
  rfid?: boolean;
  size?: number;
  className?: string;
}

/**
 * Layered geometric SVG spool rendered in the ACE slot's real RGB color.
 * Gently rotates the hub and coil sheen when actively feeding filament.
 */
export function FilamentSpool({ color, material, loaded, feeding = false, size = 76, className }: FilamentSpoolProps) {
  const uid = useId().replace(/:/g, "");
  const [r, g, b] = color;
  const fill = rgbCss(color);
  // Subtle luminance check so white/black spools keep crisp contrast against the flange.
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const strandShade = lum > 0.55 ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.2)";
  const flangeRim = lum > 0.8 ? "rgba(0,0,0,0.22)" : "rgba(255,255,255,0.14)";

  if (!loaded) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        fill="none"
        aria-hidden="true"
        className={cn("shrink-0 text-muted-foreground/45", className)}
      >
        <circle cx="40" cy="40" r="31" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" />
        <circle cx="40" cy="40" r="11" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
        <circle cx="40" cy="40" r="4" fill="currentColor" opacity="0.35" />
      </svg>
    );
  }

  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true" className="block overflow-visible">
        <defs>
          <radialGradient id={`coil-${uid}`} cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity={lum > 0.7 ? 0.45 : 0.28} />
            <stop offset="55%" stopColor={fill} stopOpacity="1" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.42" />
          </radialGradient>
          <linearGradient id={`sheen-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.28" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.25" />
          </linearGradient>
        </defs>

        {/* Outer metallic flange */}
        <circle cx="40" cy="40" r="34" fill="#23252a" stroke={flangeRim} strokeWidth="1.25" />
        <circle cx="40" cy="40" r="31.5" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />

        {/* Filament guide strand emerging when actively feeding */}
        {feeding && (
          <path
            d="M40 7 C52 7 66 5 76 5"
            stroke={fill}
            strokeWidth="2.5"
            strokeLinecap="round"
            opacity="0.9"
          />
        )}

        {/* Rotating coil + inner flange cutouts */}
        <motion.g
          style={{ transformOrigin: "40px 40px" }}
          animate={feeding ? { rotate: 360 } : { rotate: 0 }}
          transition={
            feeding
              ? { repeat: Infinity, duration: 5.5, ease: "linear" }
              : { duration: 0.35, ease: [0.23, 1, 0.32, 1] }
          }
        >
          {/* Real-color filament coil base */}
          <circle cx="40" cy="40" r="28" fill={fill} />
          <circle cx="40" cy="40" r="28" fill={`url(#coil-${uid})`} />

          {/* Concentric wound strand rings */}
          {[25.5, 22.8, 20.1, 17.4].map((rad) => (
            <circle key={rad} cx="40" cy="40" r={rad} stroke={strandShade} strokeWidth="0.9" />
          ))}

          {/* Spool hub with radial window cutouts */}
          <circle cx="40" cy="40" r="14.5" fill="#1e2025" stroke="rgba(255,255,255,0.12)" strokeWidth="0.9" />
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <rect
              key={deg}
              x="38.2"
              y="28.2"
              width="3.6"
              height="6"
              rx="1.8"
              fill={fill}
              opacity="0.72"
              transform={`rotate(${deg} 40 40)`}
            />
          ))}
        </motion.g>

        {/* Stationary specular gloss + center bore */}
        <circle cx="40" cy="40" r="28" fill={`url(#sheen-${uid})`} pointerEvents="none" />
        <circle cx="40" cy="40" r="6.5" fill="#0f1115" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
        <circle cx="40" cy="40" r="2.8" fill="#2c2f36" />
        {material && (
          <title>{material}</title>
        )}
      </svg>
    </div>
  );
}
