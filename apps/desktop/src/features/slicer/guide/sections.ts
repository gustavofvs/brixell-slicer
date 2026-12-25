/** What cutting a part level by level tells about it, as a person turning it in their hands would see. */
export interface Sections {
  /** Smallest upright round hole up to `HOLE_MM`, its diameter in mm; null when there is none. */
  holeMm: number | null;
  /** A closed bottom under a large opening that reaches the top: a cup, a pot, a tray. */
  vessel: boolean;
  /** Smallest separate piece of the part that stands on the bed, mm². */
  footMm2: number;
  /** Smallest layer above the first millimetres, mm²: tips have no time to cool. */
  tipMm2: number;
  /** Largest layer, mm². */
  bulkMm2: number;
}

/** One closed line of a level. */
export interface Loop {
  /** Signed: a hole is negative. */
  area: number;
  /** Sums over the area, signed like it: x, y, x², y² and xy. */
  sums: [x: number, y: number, xx: number, yy: number, xy: number];
  length: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  points: number;
}

const LEVELS = 24;
const HOLE_MM = 25;
/** Near the bed, but over the rounding of a mesh that does not start at exactly 0. */
const FOOT_MM = 0.2;
/** Shares of the height read as well: the tips are there. */
const NEAR_TOP = [0.985, 0.995];
const TIP_FROM_MM = 4;
/** Less than this is a crumb of the mesh. */
const CRUMB_MM2 = 0.2;
const OPENING_MM2 = 150;

/** `points` holds the corners of the triangles as they stand on the bed, nine numbers each; `normals`, which way each faces in x and y. */
export function readSections(points: Float32Array, normals: Float32Array): Sections | null {
  let floor = Infinity;
  let top = -Infinity;
  for (let i = 2; i < points.length; i += 3) {
    floor = Math.min(floor, points[i]!);
    top = Math.max(top, points[i]!);
  }
  const height = top - floor;
  if (!(height > FOOT_MM * 2)) return null;
  const levels = [
    FOOT_MM,
    ...Array.from({ length: LEVELS }, (_, k) => ((k + 0.5) / LEVELS) * height).filter((z) => z > FOOT_MM * 2),
    ...NEAR_TOP.map((share) => share * height),
  ].map((z) => floor + z);

  const { loops, area } = cutLevels(points, normals, levels);
  const foot = loops[0]!.filter((l) => l.area > CRUMB_MM2);
  const upper = levels.flatMap((z, k) => (z - floor > TIP_FROM_MM && area[k]! > CRUMB_MM2 ? [area[k]!] : []));
  const holes = loops.slice(1).flatMap((level) => level.filter(isRoundHole).map((l) => 2 * Math.sqrt(-l.area / Math.PI)));
  return {
    holeMm: holes.length > 0 ? Math.min(...holes) : null,
    vessel: isVessel(loops),
    footMm2: foot.length > 0 ? Math.min(...foot.map((l) => l.area)) : Math.max(0, area[0]!),
    tipMm2: upper.length > 0 ? Math.min(...upper) : Math.max(0, area[0]!),
    bulkMm2: Math.max(...area),
  };
}

/** The closed lines and the area of the part at each height, lowest first. */
export function cutLevels(points: Float32Array, normals: Float32Array, levels: readonly number[]): { loops: Loop[][]; area: Float64Array } {
  const area = new Float64Array(levels.length);
  const lines: number[][] = levels.map(() => []);
  const at = new Float64Array(4);
  for (let t = 0; t * 9 < points.length; t++) {
    const o = t * 9;
    const z0 = points[o + 2]!;
    const z1 = points[o + 5]!;
    const z2 = points[o + 8]!;
    const low = Math.min(z0, z1, z2);
    const high = Math.max(z0, z1, z2);
    for (let k = firstOver(levels, low); k < levels.length && levels[k]! <= high; k++) {
      const z = levels[k]!;
      let found = 0;
      for (let e = 0; e < 3 && found < 4; e++) {
        let a = o + e * 3;
        let b = o + ((e + 1) % 3) * 3;
        // The same end first whichever triangle asks, so that neighbours meet at the very same point.
        if (points[a + 2]! > points[b + 2]!) [a, b] = [b, a];
        const za = points[a + 2]!;
        const zb = points[b + 2]!;
        if (za >= z || zb < z) continue;
        const share = (z - za) / (zb - za);
        at[found++] = points[a]! + (points[b]! - points[a]!) * share;
        at[found++] = points[a + 1]! + (points[b + 1]! - points[a + 1]!) * share;
      }
      if (found < 4) continue;
      let [ax, ay, bx, by] = at as unknown as [number, number, number, number];
      // The solid stays on the left: round the outside one way, round a hole the other.
      if ((bx - ax) * -normals[t * 2 + 1]! + (by - ay) * normals[t * 2]! < 0) [ax, ay, bx, by] = [bx, by, ax, ay];
      area[k] = area[k]! + (ax * by - bx * ay) / 2;
      lines[k]!.push(ax, ay, bx, by);
    }
  }
  return { loops: lines.map(chain), area };
}

function firstOver(levels: readonly number[], z: number): number {
  let lo = 0;
  let hi = levels.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (levels[mid]! < z) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Joins the lines of one level end to end. One that never closes, on a broken mesh, is left out. */
function chain(lines: number[]): Loop[] {
  const key = (x: number, y: number) => `${Math.round(x * 200)},${Math.round(y * 200)}`;
  const from = new Map<string, number[]>();
  for (let i = 0; i < lines.length; i += 4) {
    const k = key(lines[i]!, lines[i + 1]!);
    if (k === key(lines[i + 2]!, lines[i + 3]!)) continue;
    const there = from.get(k);
    if (there) there.push(i);
    else from.set(k, [i]);
  }
  const out: Loop[] = [];
  for (const [start, first] of from) {
    while (first.length > 0) {
      const loop: Loop = { area: 0, sums: [0, 0, 0, 0, 0], length: 0, minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, points: 0 };
      let next: string = start;
      let closed = false;
      for (;;) {
        const i = from.get(next)?.pop();
        if (i === undefined) break;
        const [ax, ay, bx, by] = [lines[i]!, lines[i + 1]!, lines[i + 2]!, lines[i + 3]!];
        const cross = ax * by - bx * ay;
        loop.area += cross / 2;
        loop.sums[0] += ((ax + bx) * cross) / 6;
        loop.sums[1] += ((ay + by) * cross) / 6;
        loop.sums[2] += ((ax * ax + ax * bx + bx * bx) * cross) / 12;
        loop.sums[3] += ((ay * ay + ay * by + by * by) * cross) / 12;
        loop.sums[4] += ((ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) * cross) / 24;
        loop.length += Math.hypot(bx - ax, by - ay);
        loop.minX = Math.min(loop.minX, ax);
        loop.maxX = Math.max(loop.maxX, ax);
        loop.minY = Math.min(loop.minY, ay);
        loop.maxY = Math.max(loop.maxY, ay);
        loop.points++;
        next = key(bx, by);
        if (next === start) {
          closed = true;
          break;
        }
      }
      if (closed) out.push(loop);
    }
  }
  return out;
}

function isRoundHole(l: Loop): boolean {
  const [w, d] = [l.maxX - l.minX, l.maxY - l.minY];
  if (l.area > -CRUMB_MM2 || l.points < 8 || Math.max(w, d) > HOLE_MM) return false;
  return Math.abs(w - d) < 0.05 * Math.max(w, d) + 0.05 && (4 * Math.PI * -l.area) / (l.length * l.length) > 0.93;
}

/** One opening from somewhere above the bottom to the top, with a floor under it. */
function isVessel(loops: readonly Loop[][]): boolean {
  const top = loops[loops.length - 2]!;
  return top.some((opening) => {
    if (opening.area > -OPENING_MM2) return false;
    const x = (opening.minX + opening.maxX) / 2;
    const y = (opening.minY + opening.maxY) / 2;
    const over = (l: Loop) => l.minX < x && l.maxX > x && l.minY < y && l.maxY > y;
    const bottom = loops[0]!;
    const floor = bottom.some((l) => l.area > 0 && over(l)) && !bottom.some((l) => l.area < -CRUMB_MM2 && over(l));
    const middle = loops.slice(Math.floor(loops.length / 2), -2);
    return floor && middle.every((level) => level.some((l) => l.area < -OPENING_MM2 && over(l)));
  });
}
