import { type CSSProperties, useId, useMemo } from "react";
import { cn } from "@/lib/utils";
import type { Purpose, Taste } from "../../guide/recipe";

/** How many layers the same thing takes: the steps are what the choice changes. */
export const TASTE_LAYERS: Record<Taste, number> = { fast: 7, balanced: 11, beautiful: 18, extreme: 32 };

/** The filament each purpose is drawn in. */
export const PURPOSE_COLORS: Record<Purpose, string> = { display: "#e8590c", use: "#2f6bff", sell: "#1f9d61" };

const W = 72;
const H = 64;

/** A solid seen from the front: whether it has plastic at `x` (-1 to 1) and `y` (0 on the plate, 1 at the top). */
type Solid = (x: number, y: number) => boolean;

const within = (x: number, y: number, x1: number, x2: number, y1: number, y2: number) => x >= x1 && x <= x2 && y >= y1 && y <= y2;

/** Half the width of the vase at each height, joined by soft curves. */
const VASE: [number, number][] = [
  [0, 0.4],
  [0.36, 0.78],
  [0.78, 0.3],
  [1, 0.52],
];
const vase: Solid = (x, y) => {
  const i = VASE.findIndex(([at]) => at >= y);
  const [y1, w1] = VASE[Math.max(0, i - 1)]!;
  const [y2, w2] = VASE[Math.max(0, i)]!;
  const k = y2 > y1 ? (y - y1) / (y2 - y1) : 0;
  return Math.abs(x) <= w1 + (w2 - w1) * (1 - Math.cos(k * Math.PI)) * 0.5;
};

/** A wall hook: the back, the arm with its brace, and the tip that holds. */
const hook: Solid = (x, y) =>
  within(x, y, -0.72, -0.4, 0, 1) || within(x, y, -0.4, 0.72, 0.34, 0.54) || within(x, y, 0.42, 0.72, 0.34, 0.8) || (x >= -0.4 && x <= 0.42 && y <= 0.34 && y >= 0.02 + (x + 0.4) * 0.4);

const parcel: Solid = (x, y) => within(x, y, -0.7, 0.7, 0, 0.54) || within(x, y, -0.8, 0.8, 0.52, 0.72);
const ribbon: Solid = (x, y) => within(x, y, -0.13, 0.13, 0, 0.74) || ((Math.abs(x) - 0.3) / 0.32) ** 2 + ((y - 0.86) / 0.14) ** 2 <= 1;

const SOLIDS: Record<Purpose, { solid: Solid; second?: boolean }[]> = {
  display: [{ solid: vase }],
  use: [{ solid: hook }],
  sell: [{ solid: parcel }, { solid: ribbon, second: true }],
};

interface Bead {
  x: number;
  y: number;
  width: number;
  layer: number;
  second: boolean;
}

/** The solid cut in `layers`, each one a line of plastic for every stretch it fills. */
function slice(purpose: Purpose, layers: number): Bead[] {
  const step = 0.5;
  return SOLIDS[purpose].flatMap(({ solid, second = false }) =>
    Array.from({ length: layers }, (_, layer) => {
      const beads: Bead[] = [];
      let from: number | null = null;
      for (let x = 0; x <= W + step; x += step) {
        const inside = x <= W && solid((x / W) * 2 - 1, (layer + 0.5) / layers);
        if (inside) from ??= x;
        else if (from !== null) {
          beads.push({ x: from, y: H - ((layer + 1) * H) / layers, width: x - from, layer, second });
          from = null;
        }
      }
      return beads;
    }).flat(),
  );
}

/**
 * What the person is choosing, printed line by line from the plate up. `loop` keeps
 * printing it, for the wait while the real part is sliced.
 */
export function LayerFigure({ purpose, taste = "balanced", loop = false, className }: { purpose: Purpose; taste?: Taste; loop?: boolean; className?: string }) {
  const id = useId();
  const layers = TASTE_LAYERS[taste];
  const beads = useMemo(() => slice(purpose, layers), [purpose, layers]);
  const h = H / layers;
  const color = PURPOSE_COLORS[purpose];
  return (
    <svg viewBox={`-2 -2 ${W + 4} ${H + 6}`} className={cn("layer-figure overflow-visible", className)} data-loop={loop || undefined} aria-hidden="true">
      <defs>
        {[color, `color-mix(in oklab, ${color} 22%, white)`].map((c, i) => (
          // The same light on every line makes the stack read as round.
          <linearGradient key={i} id={`${id}-${i}`} gradientUnits="userSpaceOnUse" x1={W * 0.08} x2={W * 0.92}>
            <stop offset="0" style={{ stopColor: `color-mix(in oklab, ${c} 78%, white)` }} />
            <stop offset="0.45" style={{ stopColor: c }} />
            <stop offset="1" style={{ stopColor: `color-mix(in oklab, ${c} 68%, black)` }} />
          </linearGradient>
        ))}
      </defs>
      <ellipse cx={W / 2} cy={H + 1} rx={W * 0.46} ry="2.6" fill="currentColor" opacity="0.12" />
      {beads.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={b.y}
          width={b.width}
          height={h * 0.93}
          rx={Math.min(h * 0.46, b.width / 2)}
          fill={`url(#${id}-${b.second ? 1 : 0})`}
          style={{ "--at": b.layer / layers, "--from": b.layer % 2 ? "100%" : "0%" } as CSSProperties}
        />
      ))}
    </svg>
  );
}
