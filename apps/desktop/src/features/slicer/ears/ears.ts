import { insideOf, sectionOf, type Body, type Section } from "../cut/plane";
import { attachTo, detachFrom, type Footprint, type Placement } from "../geometry";

/** A disc on the first layer, joined to the part, that holds a corner down. */
export interface BrimEar {
  /** Its middle from the part's center, in the part's own mm: it moves, turns and grows with the part. */
  at: [number, number, number];
  /** Its radius on the plate, mm. */
  r: number;
}

type Point = [number, number];
type Placed = { placement: Placement; footprint: Footprint };

export const EAR_RADIUS = { min: 2, max: 20, start: 5 };
/** How far from the part a click on the plate still means its edge. */
export const REACH = 8;
/** A click this near a corner means the corner. */
const TO_CORNER = 3;
/** Ears further than this from the plate belong to a side the part no longer stands on. */
const ON_PLATE = 0.3;
/** Corners wider than this don't lift: the same limit the slicer starts from. */
const SHARP = 125;
/** Corners are judged this far before and after them, so a small rounding is still one corner. */
const AROUND = 1;

const NO_TURN = { rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };

/** Where an ear is on the plate; null when the part was turned and that side is up in the air. */
export function earOnPlate({ placement, footprint }: Placed, ear: BrimEar): Point | null {
  const [x, y, z] = detachFrom(placement, { offset: ear.at, ...NO_TURN }).offset;
  return Math.abs(z + footprint.lift) <= ON_PLATE ? [placement.x + x, placement.y + y] : null;
}

/** An ear at a point of the plate, kept with the part. */
export const earAt = ({ placement, footprint }: Placed, [x, y]: Point, r: number): BrimEar => ({
  at: attachTo(placement, { offset: [x - placement.x, y - placement.y, -footprint.lift], ...NO_TURN }).offset,
  r,
});

/** The ears of a part that reach the plate: x, y and radius, mm. */
export const earsOnPlate = (o: Placed & { brimEars?: BrimEar[] }): [number, number, number][] =>
  (o.brimEars ?? []).flatMap((e) => {
    const at = earOnPlate(o, e);
    return at ? [[...at, e.r] as [number, number, number]] : [];
  });

/** What a part draws on the plate. */
export const footOf = (bodies: Body[]) => sectionOf(bodies, { at: [0, 0, 0.1], turn: [0, 0, 0, 1] });

/** The outlines of a section as closed lines; its pieces come in no order. */
function loopsOf(lines: Float32Array): Point[][] {
  const key = (x: number, y: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
  const points = new Map<string, { at: Point; next: string[] }>();
  const put = (x: number, y: number) => {
    const k = key(x, y);
    if (!points.has(k)) points.set(k, { at: [x, y], next: [] });
    return k;
  };
  for (let i = 0; i < lines.length; i += 4) {
    const a = put(lines[i]!, lines[i + 1]!);
    const b = put(lines[i + 2]!, lines[i + 3]!);
    if (a === b) continue;
    points.get(a)!.next.push(b);
    points.get(b)!.next.push(a);
  }
  const loops: Point[][] = [];
  const seen = new Set<string>();
  for (const start of points.keys()) {
    if (seen.has(start)) continue;
    const loop: Point[] = [];
    for (let k: string | undefined = start; k; k = points.get(k)!.next.find((n) => !seen.has(n))) {
      seen.add(k);
      loop.push(points.get(k)!.at);
    }
    if (loop.length > 2) loops.push(loop);
  }
  return loops;
}

/** The corners of a part on the plate that stick out and could lift, sharpest first. */
export function cornersOf(foot: Section): Point[] {
  const found: { at: Point; angle: number }[] = [];
  for (const { lines, hollow } of foot.outlines) {
    if (hollow) continue;
    for (const loop of loopsOf(lines)) {
      const n = loop.length;
      const walk = (from: number, step: number): Point => {
        let left = AROUND;
        for (let i = from, k = 0; k < n; k++) {
          const [a, b] = [loop[i]!, loop[(i + step) % n]!];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len >= left) return [a[0] + ((b[0] - a[0]) * left) / len, a[1] + ((b[1] - a[1]) * left) / len];
          left -= len;
          i = (i + step) % n;
        }
        return loop[from]!;
      };
      for (let i = 0; i < n; i++) {
        const at = loop[i]!;
        const [a, b] = [walk(i, n - 1), walk(i, 1)];
        const [ux, uy, vx, vy] = [a[0] - at[0], a[1] - at[1], b[0] - at[0], b[1] - at[1]];
        const size = Math.hypot(ux, uy) * Math.hypot(vx, vy);
        if (size < 1e-9) continue;
        const angle = (Math.acos(Math.min(1, Math.max(-1, (ux * vx + uy * vy) / size))) * 180) / Math.PI;
        if (angle >= SHARP) continue;
        // Plastic between its two sides and none past it: it sticks out, and no other body covers it.
        const [mx, my] = [(ux + vx) / 2, (uy + vy) / 2];
        const len = Math.hypot(mx, my) || 1;
        const [sx, sy] = [(mx / len) * 0.05, (my / len) * 0.05];
        if (insideOf(foot, at[0] + sx, at[1] + sy) && !insideOf(foot, at[0] - sx, at[1] - sy)) found.push({ at, angle });
      }
    }
  }
  found.sort((a, b) => a.angle - b.angle);
  // Of the points of one rounding, the sharpest.
  const kept: Point[] = [];
  for (const { at } of found) if (kept.every((k) => Math.hypot(k[0] - at[0], k[1] - at[1]) > 2 * AROUND)) kept.push(at);
  return kept;
}

/** Where on the part's edge a click goes: a corner when one is near, else the closest point. */
export function snapToEdge(foot: Section, corners: Point[], [x, y]: Point): { at: Point; far: number } | null {
  let best: { at: Point; far: number } | null = null;
  for (const { lines, hollow } of foot.outlines) {
    if (hollow) continue;
    for (let i = 0; i < lines.length; i += 4) {
      const [ax, ay] = [lines[i]!, lines[i + 1]!];
      const [dx, dy] = [lines[i + 2]! - ax, lines[i + 3]! - ay];
      const k = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const at: Point = [ax + dx * k, ay + dy * k];
      const far = Math.hypot(at[0] - x, at[1] - y);
      if (!best || far < best.far) best = { at, far };
    }
  }
  if (!best) return null;
  const { at, far } = best;
  const corner = corners.find((c) => Math.hypot(c[0] - at[0], c[1] - at[1]) <= TO_CORNER);
  return { at: corner ?? at, far };
}
