import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import spoolClassicCoil from "@/assets/printers/spool-classic-coil.webp";
import spoolClassicEmpty from "@/assets/printers/spool-classic-empty.webp";
import spoolClassicFrame from "@/assets/printers/spool-classic-frame.webp";
import spoolClassicHalfCoil from "@/assets/printers/spool-classic-half-coil.webp";
import spoolClassicHalfFrame from "@/assets/printers/spool-classic-half-frame.webp";
import spoolClassicHalfSpec from "@/assets/printers/spool-classic-half-spec.webp";
import spoolClassicLowCoil from "@/assets/printers/spool-classic-low-coil.webp";
import spoolClassicLowFrame from "@/assets/printers/spool-classic-low-frame.webp";
import spoolClassicLowSpec from "@/assets/printers/spool-classic-low-spec.webp";
import spoolClassicQuarterCoil from "@/assets/printers/spool-classic-quarter-coil.webp";
import spoolClassicQuarterFrame from "@/assets/printers/spool-classic-quarter-frame.webp";
import spoolClassicQuarterSpec from "@/assets/printers/spool-classic-quarter-spec.webp";
import spoolClassicSpec from "@/assets/printers/spool-classic-spec.webp";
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
import { useSpoolStyle, type SpoolStyle } from "@/lib/spoolStyle";
import { cn } from "@/lib/utils";
import { rgbCss } from "../mapping";
import { DEFAULT_CAPACITY_GRAMS, spoolFillLevel, type SpoolFillTier } from "./filamentTracker";

const InteractiveSpool3D = lazy(() => import("./InteractiveSpool3D"));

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
  /** Enable real 3D rotation when holding Shift and hovering. */
  interactive?: boolean;
  size?: number;
  className?: string;
}

interface TierAssets {
  frame: string;
  coil: string;
  spec: string;
  coilOverFrame: boolean;
}

const PERFORATED_ASSETS: Record<Exclude<SpoolFillTier, "empty">, TierAssets> = {
  full: { frame: spoolFrame, coil: spoolCoil, spec: spoolSpec, coilOverFrame: false },
  half: { frame: spoolEmpty, coil: spoolHalfCoil, spec: spoolHalfSpec, coilOverFrame: true },
  quarter: { frame: spoolQuarterFrame, coil: spoolQuarterCoil, spec: spoolQuarterSpec, coilOverFrame: false },
  low: { frame: spoolEmpty, coil: spoolLowCoil, spec: spoolLowSpec, coilOverFrame: true },
};

const CLASSIC_ASSETS: Record<Exclude<SpoolFillTier, "empty">, TierAssets> = {
  full: { frame: spoolClassicFrame, coil: spoolClassicCoil, spec: spoolClassicSpec, coilOverFrame: false },
  half: { frame: spoolClassicHalfFrame, coil: spoolClassicHalfCoil, spec: spoolClassicHalfSpec, coilOverFrame: false },
  quarter: { frame: spoolClassicQuarterFrame, coil: spoolClassicQuarterCoil, spec: spoolClassicQuarterSpec, coilOverFrame: false },
  low: { frame: spoolClassicLowFrame, coil: spoolClassicLowCoil, spec: spoolClassicLowSpec, coilOverFrame: false },
};

// One shared Shift-key listener across every spool in the app.
let shiftPressed = false;
const shiftListeners = new Set<() => void>();
let shiftBound = false;

function notifyShift(next: boolean) {
  if (shiftPressed === next) return;
  shiftPressed = next;
  for (const cb of shiftListeners) cb();
}

function bindShiftEvents() {
  if (shiftBound || typeof window === "undefined") return;
  shiftBound = true;
  window.addEventListener("keydown", (e) => {
    if (e.key === "Shift") notifyShift(true);
  });
  window.addEventListener("keyup", (e) => {
    if (e.key === "Shift") notifyShift(false);
  });
  window.addEventListener("blur", () => notifyShift(false));
}

function subscribeShift(cb: () => void) {
  bindShiftEvents();
  shiftListeners.add(cb);
  return () => shiftListeners.delete(cb);
}

function useShiftKey(): boolean {
  return useSyncExternalStore(
    subscribeShift,
    () => shiftPressed,
    () => false,
  );
}

/**
 * Photorealistic 3D filament spool built from tiny static WebP layers (zero
 * WebGL / CPU cost at rest). Supports both the light-gray perforated style and
 * the classic matte-charcoal style. Hold Shift and hover to mount a real
 * interactive Three.js 3D spool you can rotate freely in any direction.
 */
export function FilamentSpool({
  color,
  material,
  loaded,
  feeding = false,
  remainingGrams,
  capacityGrams,
  spoolStyle,
  interactive = true,
  size = 86,
  className,
}: FilamentSpoolProps) {
  const { style: globalStyle } = useSpoolStyle();
  const activeStyle = spoolStyle ?? globalStyle;
  const shiftHeld = useShiftKey();
  const [hovered, setHovered] = useState(false);
  const [initialPointer, setInitialPointer] = useState<{ x: number; y: number } | undefined>(undefined);

  const show3D = interactive && shiftHeld && hovered;

  useEffect(() => {
    if (!show3D) return;
    // Pointer capture or leaving window while Shift is pressed cleans up cleanly.
    const onBlur = () => setHovered(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [show3D]);

  const fill = rgbCss(color);
  const level =
    loaded && remainingGrams !== undefined
      ? spoolFillLevel(remainingGrams, capacityGrams ?? DEFAULT_CAPACITY_GRAMS)
      : { ratio: loaded ? 1 : 0, tier: (loaded ? "full" : "empty") as SpoolFillTier };

  const tier = !loaded ? "empty" : level.tier;
  const emptySrc = activeStyle === "classic" ? spoolClassicEmpty : spoolEmpty;
  const tierMap = activeStyle === "classic" ? CLASSIC_ASSETS : PERFORATED_ASSETS;

  const updatePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    setInitialPointer({
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: ((e.clientY - rect.top) / rect.height) * 2 - 1,
    });
  };

  const staticContent = (() => {
    if (!loaded || tier === "empty") {
      return (
        <img
          src={emptySrc}
          alt=""
          draggable={false}
          className={cn(
            "h-full w-full object-contain",
            activeStyle === "classic" && "-scale-x-100",
            !loaded && "opacity-35 grayscale",
          )}
        />
      );
    }
    const assets = tierMap[tier];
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
      <>
        {/* Mirror classic render horizontally so both spool styles face the exact same 3/4 direction */}
        <div className={cn("relative h-full w-full", activeStyle === "classic" && "-scale-x-100")}>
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
        </div>
        {feeding && (
          <span
            className="absolute top-1.5 right-1.5 size-2.5 rounded-full border border-white/80 shadow-sm"
            style={{ backgroundColor: fill }}
          />
        )}
      </>
    );
  })();

  return (
    <div
      data-fill-tier={tier}
      data-spool-style={activeStyle}
      data-interactive-3d={show3D ? "true" : undefined}
      onPointerEnter={(e) => {
        if (!interactive) return;
        updatePointer(e);
        setHovered(true);
      }}
      onPointerMove={(e) => {
        if (!interactive) return;
        if (!hovered) setHovered(true);
        if (!show3D) updatePointer(e);
      }}
      onPointerLeave={() => {
        if (!interactive) return;
        setHovered(false);
      }}
      onClick={(e) => {
        if (interactive && e.shiftKey) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      className={cn(
        "relative shrink-0 select-none transition-transform duration-200 ease-out-soft",
        show3D ? "z-20 scale-[1.18] cursor-grab active:cursor-grabbing" : loaded && "group-hover:scale-[1.04]",
        className,
      )}
      style={{
        width: size,
        height: size,
        filter:
          loaded && feeding
            ? `drop-shadow(0 6px 14px color-mix(in srgb, ${fill} 38%, transparent))`
            : loaded
              ? "drop-shadow(0 4px 10px rgb(0 0 0 / 0.18))"
              : undefined,
      }}
      title={loaded ? material || undefined : undefined}
      aria-hidden="true"
    >
      {show3D ? (
        <>
          <Suspense fallback={staticContent}>
            <InteractiveSpool3D
              color={color}
              loaded={loaded}
              fillRatio={level.ratio}
              spoolStyle={activeStyle}
              size={size}
              initialPointer={initialPointer}
            />
          </Suspense>
          <span className="pointer-events-none absolute -top-1 -right-1 rounded-full border border-border-strong bg-popover/90 px-1.5 py-px text-2xs font-num text-foreground shadow-sm">
            3D
          </span>
        </>
      ) : (
        staticContent
      )}
    </div>
  );
}
