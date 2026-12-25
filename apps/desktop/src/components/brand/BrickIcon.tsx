import type * as React from "react";
import { cn } from "@/lib/utils";

/** A brick on the grid: where it starts (right, left, up) and how far it goes. Listed from the back to the front. */
type Brick = readonly [x: number, y: number, z: number, w: number, d: number, h: number];
type Face = "top" | "left" | "right";

const slabs = (count: number, w: number, d: number, h: number, gap: number): Brick[] =>
  Array.from({ length: count }, (_, i) => [0, 0, i * (h + gap), w, d, h]);

const SPOOL = "spool";

/**
 * Icons built with the bricks of the Brixell mark, seen from the same corner.
 * Each shows the thing it stands for as the printer would stack it. For the few large places that lead the
 * eye; small ones and lists use the flat half of the family, in `components/icons`.
 */
const BRICKS = {
  // Pages of the app
  home: [[0, 0, 0, 3.6, 3.6, 2.2], [-0.4, -0.4, 2.4, 4.4, 4.4, 0.7], [0.5, 0.5, 3.3, 2.6, 2.6, 0.8]],
  hub: [[0, 0, 0, 1.8, 1.8, 1.8], [2.1, 0, 0, 1.8, 1.8, 1.8], [1, 2.1, 0, 1.8, 1.8, 1.8]],
  community: [[0, 0, 0, 1.6, 1.6, 1.7], [0.2, 0.2, 2, 1.2, 1.2, 1.2], [2.1, 0.5, 0, 1.6, 1.6, 1.7], [2.3, 0.7, 2, 1.2, 1.2, 1.2]],
  plugins: [[0, 0, 0, 4, 2.2, 1.8], [0.5, 0.6, 1.8, 1, 1, 0.6], [2.5, 0.6, 1.8, 1, 1, 0.6]],
  prepare: [[0, 0, 0, 4.4, 4.4, 0.5], [0.9, 0.9, 0.7, 2.6, 2.6, 2.4]],
  preview: [...slabs(2, 4, 4, 0.8, 0.35), [0, 0, 2.3, 4, 1.8, 0.8], [0, 2.1, 2.3, 1.8, 1.9, 0.8]],
  printer: [[0, 0, 0, 4, 4, 0.6], [0.1, 1.6, 0.6, 0.7, 0.8, 3.2], [1.4, 1.5, 2.2, 1.2, 1, 1.3], [3.2, 1.6, 0.6, 0.7, 0.8, 3.2], [0.1, 1.6, 3.8, 3.8, 0.8, 0.7]],
  // Blocks of the sidebar
  filaments: SPOOL,
  objects: [[0, 0, 0, 3, 3, 3]],
  process: [...slabs(3, 4, 4, 0.75, 0.35), [1.3, 1.3, 3.5, 1.4, 1.4, 1.5]],
} satisfies Record<string, readonly Brick[] | typeof SPOOL>;

export type BrickIconName = keyof typeof BRICKS;

const SIZE = 20;
const PAD = 0.5;

/** The three faces of each brick that look at the viewer, fitted to the drawing. */
function facesOf(bricks: readonly Brick[]): { face: Face; d: string }[][] {
  const point = (x: number, y: number, z: number) => [(x - y) * 0.866, (x + y) / 2 - z] as const;
  const solids = bricks.map(([x, y, z, w, d, h]) => {
    const [r, f, t] = [x + w, y + d, z + h];
    return [
      { face: "top" as const, corners: [point(x, y, t), point(r, y, t), point(r, f, t), point(x, f, t)] },
      { face: "left" as const, corners: [point(x, f, t), point(r, f, t), point(r, f, z), point(x, f, z)] },
      { face: "right" as const, corners: [point(r, y, t), point(r, f, t), point(r, f, z), point(r, y, z)] },
    ];
  });
  const faces = solids.flat();
  const xs = faces.flatMap((f) => f.corners.map((c) => c[0]));
  const ys = faces.flatMap((f) => f.corners.map((c) => c[1]));
  const [left, right, up, down] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (SIZE - 2 * PAD) / Math.max(right - left, down - up);
  const place = (v: number, from: number, to: number) => (SIZE / 2 + scale * (v - (from + to) / 2)).toFixed(2);
  return solids.map((solid) =>
    solid.map(({ face, corners }) => ({
      face,
      d: `M${corners.map(([x, y]) => `${place(x, left, right)} ${place(y, up, down)}`).join("L")}Z`,
    })),
  );
}

const drawn = new Map<BrickIconName, { face: Face; d: string }[][]>();
function drawing(name: BrickIconName) {
  let solids = drawn.get(name);
  if (!solids) {
    const bricks: readonly Brick[] | typeof SPOOL = BRICKS[name];
    solids = bricks === SPOOL ? [] : facesOf(bricks);
    drawn.set(name, solids);
  }
  return solids;
}

interface BrickIconProps {
  name: BrickIconName;
  /** The bricks fall into place, one after the other, each time this turns on. */
  build?: boolean;
  className?: string;
}

export function BrickIcon({ name, build = false, className }: BrickIconProps) {
  return (
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" data-build={build || undefined} className={cn("brick-icon size-6 shrink-0", className)}>
      {BRICKS[name] === SPOOL ? (
        <>
          <ellipse cx="6.2" cy="10" rx="4.4" ry="8.8" data-face="right" />
          <path d="M6.2 4h7.2v12H6.2Z" data-face="left" />
          <ellipse cx="13.6" cy="10" rx="4.4" ry="8.8" data-face="top" />
          <ellipse cx="13.6" cy="10" rx="1.4" ry="2.8" data-face="right" />
        </>
      ) : (
        drawing(name).map((solid, i) => (
          <g key={i} style={{ "--brick": i } as React.CSSProperties}>
            {solid.map(({ face, d }) => (
              <path key={face} d={d} data-face={face} />
            ))}
          </g>
        ))
      )}
    </svg>
  );
}
