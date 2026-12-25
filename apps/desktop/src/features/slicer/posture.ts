import { cutLevels, type Loop } from "./guide/sections";

/** How a part would stand on its layers with one side down. */
export interface Posture {
  /** Share of the height (0–1) printed as separate pieces: the nozzle crosses the air between them on every layer and leaves strings. */
  apart: number;
  /**
   * How easily a push at the top parts two layers, against the size of the part. Layers hold on to
   * each other far less than a line holds together: a cube is about 6, a thin tab standing up, hundreds.
   */
  weak: number;
}

const LEVELS = 16;
/** Denser parts are sculptures, and cutting them in every direction would take seconds. */
const MOST_CUT = 60_000;
/** Smaller pieces, against the largest layer, are tips and details: they carry nothing. */
const CARRIES = 0.08;
const CRUMB_MM2 = 0.5;

interface Piece {
  box: Pick<Loop, "minX" | "maxX" | "minY" | "maxY">;
  area: number;
  sums: number[];
}

/** The solid pieces of one level, each without its holes. */
function piecesOf(loops: readonly Loop[]): Piece[] {
  const pieces = loops.filter((l) => l.area > CRUMB_MM2).map((l): Piece => ({ box: l, area: l.area, sums: [...l.sums] }));
  for (const hole of loops) {
    if (hole.area >= 0) continue;
    const around = pieces
      .filter(({ box }) => box.minX <= hole.minX && box.maxX >= hole.maxX && box.minY <= hole.minY && box.maxY >= hole.maxY)
      .sort((a, b) => a.area - b.area)[0];
    if (!around) continue;
    around.area += hole.area;
    hole.sums.forEach((v, i) => (around.sums[i] = around.sums[i]! + v));
  }
  return pieces.filter((p) => p.area > CRUMB_MM2);
}

/** Resistance of a piece to bending the way it bends most easily, mm³. */
function stiffness({ area, sums }: Piece): number {
  const [x, y, xx, yy, xy] = sums as [number, number, number, number, number];
  const a = xx - (x * x) / area;
  const b = yy - (y * y) / area;
  const c = xy - (x * y) / area;
  const least = Math.max(0, (a + b) / 2 - Math.hypot((a - b) / 2, c));
  // Half the thickness of a rectangle that bends the same.
  return Math.sqrt((least * area) / 3);
}

const meet = (a: Piece["box"], b: Piece["box"]) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;

/** Cuts the part level by level with `down` towards the bed; null when it is too dense to look at every way. */
export function postureOf(
  positions: Float32Array,
  indices: Uint32Array,
  down: { x: number; y: number; z: number },
  scale: readonly [number, number, number] = [1, 1, 1],
): Posture | null {
  const count = Math.floor(indices.length / 3);
  if (count === 0 || count > MOST_CUT) return null;
  const up = [-down.x, -down.y, -down.z] as const;
  // Any two directions square to it and to each other will do.
  const side = Math.abs(up[2]) < 0.9 ? [-up[1], up[0], 0] : [0, -up[2], up[1]];
  const len = Math.hypot(...side);
  const [ux, uy, uz] = [side[0]! / len, side[1]! / len, side[2]! / len];
  const [vx, vy, vz] = [up[1] * uz - up[2] * uy, up[2] * ux - up[0] * uz, up[0] * uy - up[1] * ux];
  const mirrored = scale[0] * scale[1] * scale[2] < 0 ? -1 : 1;

  const points = new Float32Array(count * 9);
  const normals = new Float32Array(count * 2);
  let surface = 0;
  let floor = Infinity;
  let top = -Infinity;
  for (let t = 0; t < count; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]! * 3;
      const [x, y, z] = [positions[v]! * scale[0], positions[v + 1]! * scale[1], positions[v + 2]! * scale[2]];
      points[o + k * 3] = x * ux + y * uy + z * uz;
      points[o + k * 3 + 1] = x * vx + y * vy + z * vz;
      const h = (points[o + k * 3 + 2] = x * up[0] + y * up[1] + z * up[2]);
      floor = Math.min(floor, h);
      top = Math.max(top, h);
    }
    const [ax, ay, az] = [points[o + 3]! - points[o]!, points[o + 4]! - points[o + 1]!, points[o + 5]! - points[o + 2]!];
    const [bx, by, bz] = [points[o + 6]! - points[o]!, points[o + 7]! - points[o + 1]!, points[o + 8]! - points[o + 2]!];
    const [nx, ny] = [(ay * bz - az * by) * mirrored, (az * bx - ax * bz) * mirrored];
    normals[t * 2] = nx;
    normals[t * 2 + 1] = ny;
    surface += Math.hypot(nx, ny, ax * by - ay * bx) / 2;
  }
  const step = (top - floor) / LEVELS;
  if (!(step > 1e-3)) return null;
  const levels = Array.from({ length: LEVELS }, (_, k) => floor + (k + 0.5) * step);
  const pieces = cutLevels(points, normals, levels).loops.map(piecesOf);
  const largest = Math.max(0, ...pieces.flat().map((p) => p.area));

  let apart = 0;
  let weak = 0;
  /** How far each piece of the level above still goes up. */
  let above: { box: Piece["box"]; reach: number }[] = [];
  for (let k = LEVELS - 1; k >= 0; k--) {
    const here = pieces[k]!;
    if (here.length > 1) apart += 1 / LEVELS;
    above = here.map((p) => {
      const reach = step + Math.max(0, ...above.filter((a) => meet(a.box, p.box)).map((a) => a.reach));
      if (p.area > largest * CARRIES) weak = Math.max(weak, (reach * surface) / 6 / Math.max(stiffness(p), 1e-6));
      return { box: p.box, reach };
    });
  }
  return { apart, weak };
}
