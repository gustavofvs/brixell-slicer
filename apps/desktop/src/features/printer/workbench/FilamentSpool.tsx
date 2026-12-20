import spoolCoil from "@/assets/printers/spool-coil.webp";
import spoolEmpty from "@/assets/printers/spool-empty.webp";
import spoolFrame from "@/assets/printers/spool-frame.webp";
import spoolHalfCoil from "@/assets/printers/spool-half-coil.webp";
import spoolHalfSpec from "@/assets/printers/spool-half-spec.webp";
import spoolLowCoil from "@/assets/printers/spool-low-coil.webp";
import spoolLowSpec from "@/assets/printers/spool-low-spec.webp";
import spoolQuarterCoil from "@/assets/printers/spool-quarter-coil.webp";
import spoolQuarterFrame from "@/assets/printers/spool-quarter-frame.webp";
import spoolQuarterSpec from "@/assets/printers/spool-quarter-spec.webp";
import spoolSpec from "@/assets/printers/spool-spec.webp";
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
  size?: number;
  className?: string;
}

interface TierAssets {
  frame: string;
  coil: string;
  spec: string;
  coilOverFrame: boolean;
}

const TIER_ASSETS: Record<Exclude<SpoolFillTier, "empty">, TierAssets> = {
  full: { frame: spoolFrame, coil: spoolCoil, spec: spoolSpec, coilOverFrame: false },
  half: { frame: spoolEmpty, coil: spoolHalfCoil, spec: spoolHalfSpec, coilOverFrame: true },
  quarter: { frame: spoolQuarterFrame, coil: spoolQuarterCoil, spec: spoolQuarterSpec, coilOverFrame: false },
  low: { frame: spoolEmpty, coil: spoolLowCoil, spec: spoolLowSpec, coilOverFrame: true },
};

/**
 * Photorealistic light-gray micro-perforated 3D filament spool built from
 * tiny static WebP layers (zero WebGL / zero continuous CPU cost).
 * Visually depletes across 5 fill stages (full, half, quarter, low, empty)
 * as tracked remaining grams decrease.
 */
export function FilamentSpool({
  color,
  material,
  loaded,
  feeding = false,
  remainingGrams,
  capacityGrams,
  size = 86,
  className,
}: FilamentSpoolProps) {
  const fill = rgbCss(color);
  const tier: SpoolFillTier = !loaded
    ? "empty"
    : remainingGrams !== undefined
      ? spoolFillLevel(remainingGrams, capacityGrams ?? DEFAULT_CAPACITY_GRAMS).tier
      : "full";

  if (!loaded || tier === "empty") {
    return (
      <div
        data-fill-tier="empty"
        className={cn("relative shrink-0 select-none transition-opacity duration-200", className)}
        style={{
          width: size,
          height: size,
          filter: loaded ? "drop-shadow(0 4px 10px rgb(0 0 0 / 0.18))" : undefined,
        }}
        title={loaded ? material || undefined : undefined}
        aria-hidden="true"
      >
        <img
          src={spoolEmpty}
          alt=""
          draggable={false}
          className={cn("h-full w-full object-contain", !loaded && "opacity-35 grayscale")}
        />
      </div>
    );
  }

  const assets = TIER_ASSETS[tier];

  const coilLayer = (
    <div className="absolute inset-0" style={{ isolation: "isolate" }}>
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: fill,
          WebkitMaskImage: `url(${assets.coil})`,
          maskImage: `url(${assets.coil})`,
          WebkitMaskSize: "contain",
          maskSize: "contain",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
        }}
      />
      <img
        src={assets.coil}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain mix-blend-multiply"
      />
      <img
        src={assets.spec}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-85 mix-blend-screen"
      />
    </div>
  );

  const frameLayer = (
    <img
      src={assets.frame}
      alt=""
      draggable={false}
      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
    />
  );

  return (
    <div
      data-fill-tier={tier}
      className={cn(
        "relative shrink-0 select-none transition-transform duration-200 ease-out-soft group-hover:scale-[1.04]",
        className,
      )}
      style={{
        width: size,
        height: size,
        filter: feeding
          ? `drop-shadow(0 6px 14px color-mix(in srgb, ${fill} 38%, transparent))`
          : "drop-shadow(0 4px 10px rgb(0 0 0 / 0.18))",
      }}
      title={material || undefined}
      aria-hidden="true"
    >
      {assets.coilOverFrame ? (
        <>
          {frameLayer}
          {coilLayer}
        </>
      ) : (
        <>
          {coilLayer}
          {frameLayer}
        </>
      )}

      {feeding && (
        <span
          className="absolute top-1.5 right-1.5 size-2.5 rounded-full border border-white/80 shadow-sm"
          style={{ backgroundColor: fill }}
        />
      )}
    </div>
  );
}
