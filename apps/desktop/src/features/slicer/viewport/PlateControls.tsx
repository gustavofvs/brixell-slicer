import { Html } from "@react-three/drei";
import type { LucideIcon } from "lucide-react";
import { Hint, TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface PlateButton {
  id: string;
  label: string;
  keys?: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  /** The main action (slice): filled with the accent color. */
  primary?: boolean;
  /** Destructive (clear the plate): turns red on hover. */
  danger?: boolean;
}

interface Props {
  bed: [number, number];
  buttons: PlateButton[];
  /** Fixed DOM layer over the canvas that holds the buttons. */
  layer: React.RefObject<HTMLDivElement | null>;
}

/** 1 CSS pixel = 0.65 mm on the plate: a 40 px tile is 26 mm, readable from the default view. */
const DISTANCE = 260;
const MM_PER_PX = DISTANCE / 400;
const TILE_PX = 40;
/** Center to center, along the edge. */
const GAP_MM = 32;

/**
 * Shortcuts lying on the floor beside the right edge of the plate, as
 * Anycubic Slicer Next and Bambu Studio draw them: they belong to this plate,
 * move with the camera and sit flat next to the sheet. Real DOM buttons, so
 * they take focus, Tab and tooltips like any other button.
 */
export function PlateControls({ bed: [w, d], buttons, layer }: Props) {
  return (
    // One Html for the whole column: one React root, and the DOM's "down" is the plate's -Y.
    <Html
      transform
      distanceFactor={DISTANCE}
      position={[w + 24, d - 16 - ((buttons.length - 1) * GAP_MM) / 2, 0]}
      portal={layer as React.RefObject<HTMLElement>}
      zIndexRange={[5, 0]}
    >
      <TooltipProvider>
        <div role="toolbar" aria-label="Atalhos da placa" aria-orientation="vertical" className="flex flex-col" style={{ gap: GAP_MM / MM_PER_PX - TILE_PX }}>
          {buttons.map((b, i) => (
            <Hint key={b.id} label={b.label} keys={b.keys} side="right">
              <button
                type="button"
                aria-label={b.label}
                disabled={b.disabled}
                onClick={b.onClick}
                style={{ animationDelay: `${i * 55}ms` }}
                className={cn(
                  "plate-tile group flex size-10 items-center justify-center rounded-xl border-2 outline-none",
                  "transition-[transform,background-color,border-color,color,box-shadow] duration-200 ease-out",
                  "hover:-translate-y-0.5 hover:scale-110 active:scale-95 focus-visible:ring-4 focus-visible:ring-ring/60",
                  "disabled:pointer-events-none disabled:opacity-35",
                  b.primary
                    ? "border-primary bg-primary text-primary-foreground shadow-[0_0_18px_-2px_var(--primary)] hover:shadow-[0_0_28px_2px_var(--primary)]"
                    : b.danger
                      ? "border-foreground/30 bg-card/55 text-foreground/80 hover:border-destructive hover:bg-destructive hover:text-white"
                      : "border-foreground/30 bg-card/55 text-foreground/80 hover:border-primary hover:bg-primary/25 hover:text-foreground hover:shadow-[0_0_20px_-2px_var(--primary)]",
                )}
              >
                <b.icon className="size-5 transition-transform duration-200 group-hover:rotate-[-8deg]" strokeWidth={2.2} />
              </button>
            </Hint>
          ))}
        </div>
      </TooltipProvider>
    </Html>
  );
}
