/**
 * The nozzle of the slicing animation follows the real outline of the model:
 * these cut a triangle mesh at a height and measure the way around it.
 */

/** The parts of a vector the strand needs; three's Vector3 fits. */
interface Point {
  x: number;
  y: number;
  z: number;
}

/**
 * A point of the strand that runs from the nozzle (`s` = 0) to the part
 * (`s` = 1): out along the nozzle, over in an arc and down, swaying from side
 * to side in waves that travel with it and die out at both ends. The waves come
 * and go, and every few seconds a loop runs down the strand.
 */
export function thread<T extends Point>(out: T, tip: Point, up: Point, end: Point, reach: number, s: number, time: number): T {
  const u = 1 - s;
  const a = u * u * u;
  const b = 3 * u * u * s;
  const c = 3 * u * s * s;
  const d = s * s * s;
  const push = reach * 0.45;
  const bell = Math.sin(Math.min(1, Math.max(0, s)) * Math.PI);
  const swell = 0.62 + 0.38 * Math.sin(time * 0.9);
  const sway = bell * (Math.sin(s * 8 - time * 4.2) + 0.35 * Math.sin(s * 15 - time * 6.7)) * Math.min(15, reach * 0.17) * swell;
  // One full turn, over a short stretch that travels from the nozzle to the part.
  const run = ((time + 2) % 5) / 2.6;
  const k = run < 1 ? Math.min(1, Math.max(0, (s - run * 1.36 + 0.36) / 0.34)) : 0;
  const turn = Math.PI * 2 * k * k * (3 - 2 * k);
  const curl = bell * Math.min(15, reach * 0.2);
  const dx = end.x - tip.x;
  const dy = end.y - tip.y;
  const flat = Math.hypot(dx, dy) || 1;
  const forward = Math.sin(turn) * curl;
  out.x = a * tip.x + b * (tip.x + up.x * push) + c * end.x + d * end.x + (dx * forward - dy * sway) / flat;
  out.y = a * tip.y + b * (tip.y + up.y * push) + c * end.y + d * end.y + (dy * forward + dx * sway) / flat;
  out.z = a * tip.z + b * (tip.z + up.z * push) + c * (end.z + reach * 0.55) + d * end.z + (1 - Math.cos(turn)) * curl;
  return out;
}

/** A closed (or, on a broken mesh, open) outline: x, y pairs in mm. */
export type Loop = number[];

/** Outlines of `positions` (x, y, z triples in plate mm) cut at height `z`. */
export function sliceLoops(positions: ArrayLike<number>, indices: ArrayLike<number> | null, z: number): Loop[] {
  const points: number[] = [];
  const keys: string[] = [];
  const touching = new Map<string, number[]>();
  const count = indices ? indices.length : positions.length / 3;
  const coord = (v: number, axis: number) => positions[v * 3 + axis]!;
  const cross = (a: number, b: number) => {
    const t = (z - coord(a, 2)) / (coord(b, 2) - coord(a, 2));
    const x = coord(a, 0) + (coord(b, 0) - coord(a, 0)) * t;
    const y = coord(a, 1) + (coord(b, 1) - coord(a, 1)) * t;
    // Corners are split for shading, so ends are matched by where they are, not by index.
    const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
    const end = keys.length;
    keys.push(key);
    points.push(x, y);
    const list = touching.get(key);
    if (list) list.push(end);
    else touching.set(key, [end]);
  };
  for (let i = 0; i < count; i += 3) {
    const a = indices ? indices[i]! : i;
    const b = indices ? indices[i + 1]! : i + 1;
    const c = indices ? indices[i + 2]! : i + 2;
    const above = [coord(a, 2) > z, coord(b, 2) > z, coord(c, 2) > z];
    if (above[0] === above[1] && above[1] === above[2]) continue;
    if (above[0] !== above[1]) cross(a, b);
    if (above[1] !== above[2]) cross(b, c);
    if (above[2] !== above[0]) cross(c, a);
  }

  // Ends 2n and 2n+1 are one segment; walk from segment to segment through shared points.
  const used = new Uint8Array(keys.length / 2);
  const loops: Loop[] = [];
  for (let first = 0; first < used.length; first++) {
    if (used[first]) continue;
    used[first] = 1;
    const loop: Loop = points.slice(first * 4, first * 4 + 4);
    let end = first * 2 + 1;
    for (;;) {
      const next = touching.get(keys[end]!)?.find((e) => !used[e >> 1]);
      if (next === undefined) break;
      used[next >> 1] = 1;
      end = next ^ 1;
      loop.push(points[end * 2]!, points[end * 2 + 1]!);
    }
    if (length(loop) > 1) loops.push(loop);
  }
  return loops;
}

function length(loop: Loop): number {
  let sum = 0;
  for (let i = 2; i < loop.length; i += 2) sum += Math.hypot(loop[i]! - loop[i - 2]!, loop[i + 1]! - loop[i - 1]!);
  return sum;
}

/** The whole way of one layer: every outline in turn, with a travel move between them. */
export interface Route {
  points: number[];
  /** Distance from the start to each point. */
  at: number[];
  /** Whether the move that ends on each point lays plastic. */
  lays: boolean[];
}

export function route(loops: Loop[]): Route {
  const points: number[] = [];
  const at: number[] = [];
  const lays: boolean[] = [];
  let total = 0;
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i += 2) {
      const n = points.length;
      if (n > 0) total += Math.hypot(loop[i]! - points[n - 2]!, loop[i + 1]! - points[n - 1]!);
      points.push(loop[i]!, loop[i + 1]!);
      at.push(total);
      lays.push(i > 0);
    }
  }
  return { points, at, lays };
}

/** Where the nozzle is `distance` mm along the way, going round again past the end. */
export function along({ points, at, lays }: Route, distance: number): { x: number; y: number; lays: boolean } | null {
  const total = at[at.length - 1] ?? 0;
  if (!(total > 0)) return null;
  const d = ((distance % total) + total) % total;
  let lo = 1;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at[mid]! < d) lo = mid + 1;
    else hi = mid;
  }
  const t = (d - at[lo - 1]!) / (at[lo]! - at[lo - 1]! || 1);
  const mix = (axis: number) => points[lo * 2 - 2 + axis]! + (points[lo * 2 + axis]! - points[lo * 2 - 2 + axis]!) * t;
  return { x: mix(0), y: mix(1), lays: lays[lo]! };
}
