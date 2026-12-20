import spoolCoil from "@/assets/printers/spool-coil.webp";
import spoolFrame from "@/assets/printers/spool-frame.webp";
import spoolSpec from "@/assets/printers/spool-spec.webp";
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
 * Photorealistic 3D filament spool built from three tiny WebP layers (~34 KB
 * total, zero WebGL/JS runtime cost). Tints only the wound coil to the exact
 * ACE slot RGB color while keeping the matte charcoal flange untinted.
 */
export function FilamentSpool({ color, material, loaded, feeding = false, size = 86, className }: FilamentSpoolProps) {
  const fill = rgbCss(color);

  if (!loaded) {
    return (
      <div
        className={cn("relative shrink-0 select-none", className)}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img
          src={spoolFrame}
          alt=""
          draggable={false}
          className="h-full w-full object-contain opacity-35 grayscale"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative shrink-0 select-none transition-transform duration-200 ease-out-soft group-hover:scale-[1.04]",
        className,
      )}
      style={{
        width: size,
        height: size,
        filter: feeding ? `drop-shadow(0 6px 14px color-mix(in srgb, ${fill} 40%, transparent))` : "drop-shadow(0 4px 10px rgb(0 0 0 / 0.22))",
      }}
      title={material || undefined}
      aria-hidden="true"
    >
      {/* Isolated compositing layer so multiply blends only with the slot RGB color */}
      <div className="relative h-full w-full" style={{ isolation: "isolate" }}>
        <div
          className="absolute inset-0"
          style={{
            backgroundColor: fill,
            WebkitMaskImage: `url(${spoolCoil})`,
            maskImage: `url(${spoolCoil})`,
            WebkitMaskSize: "contain",
            maskSize: "contain",
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
            WebkitMaskPosition: "center",
            maskPosition: "center",
          }}
        />
        <img
          src={spoolCoil}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain mix-blend-multiply"
        />
        <img
          src={spoolSpec}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-85 mix-blend-screen"
        />
      </div>

      {/* Matte charcoal flange & hub sit on top, completely untinted */}
      <img
        src={spoolFrame}
        alt=""
        draggable={false}
        className="pointer-events-none absolute inset-0 h-full w-full object-contain"
      />

      {feeding && (
        <span
          className="absolute top-1.5 right-1.5 size-2.5 rounded-full border border-white/80 shadow-sm"
          style={{ backgroundColor: fill }}
        />
      )}
    </div>
  );
}
