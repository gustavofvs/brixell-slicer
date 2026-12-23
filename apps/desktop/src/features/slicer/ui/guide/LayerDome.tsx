import type { Taste } from "../../guide/recipe";

const LAYERS: Record<Taste, number> = { fast: 5, balanced: 8, beautiful: 14, extreme: 28 };
const W = 44;
const H = 24;

/** The same dome printed in thinner and thinner layers: the steps are what the choice changes. */
export function LayerDome({ taste }: { taste: Taste }) {
  const n = LAYERS[taste];
  const h = H / n;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-6 w-11" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const half = (W / 2) * Math.sqrt(1 - ((i + 0.5) / n) ** 2);
        return (
          <rect
            key={i}
            x={W / 2 - half}
            y={H - (i + 1) * h}
            width={half * 2}
            height={h}
            rx={h / 2}
            fill="currentColor"
            opacity={i % 2 ? 0.62 : 0.9}
          />
        );
      })}
    </svg>
  );
}
