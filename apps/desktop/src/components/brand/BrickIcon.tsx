import type * as React from "react";
import { cn } from "@/lib/utils";

/** A brick on the grid: where it starts (right, left, up) and how far it goes. Listed from the back to the front. */
type Brick = readonly [x: number, y: number, z: number, w: number, d: number, h: number];
type Face = "top" | "left" | "right";

/**
 * Small stacks of the bricks of the Brixell mark, seen from the same corner, for the few large empty places
 * that need a picture. Tabs, titles, menus and buttons with words take no icon; a button without words takes
 * a flat one from `components/icons`.
 */
const BRICKS = {
  /** A cube, for a model with no picture. */
  model: [[0, 0, 0, 3, 3, 3]],
  /** A part on the plate. */
  plate: [[0, 0, 0, 4.4, 4.4, 0.5], [0.9, 0.9, 0.7, 2.6, 2.6, 1.1], [0.9, 0.9, 2, 2.6, 2.6, 1.1]],
} satisfies Record<string, readonly Brick[]>;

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
    solids = facesOf(BRICKS[name]);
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
      {drawing(name).map((solid, i) => (
        <g key={i} style={{ "--brick": i } as React.CSSProperties}>
          {solid.map(({ face, d }) => (
            <path key={face} d={d} data-face={face} />
          ))}
        </g>
      ))}
    </svg>
  );
}
