import type { MeshData } from "./api";

/** What the paint brush does: support on or off, seam on or off, or a filament slot (from 1). */
export type PaintMode = "supportEnforce" | "supportBlock" | "seamEnforce" | "seamBlock" | "fuzzy" | { color: number };

/** Painted triangles of a part, by index into its mesh. */
export interface ObjectPaint {
  supportEnforce: number[];
  supportBlock: number[];
  seamEnforce: number[];
  seamBlock: number[];
  /** Walls that print rough (fuzzy skin); missing in older projects. */
  fuzzy?: number[];
  /** (triangle, filament slot from 1). */
  colors: [number, number][];
  /** Triangles painted in part only: the brush split them so a small spot on a big face stays small. Keyed by channel, then triangle. */
  fine?: FinePaint;
}

/** Each kind of paint is independent: a triangle can carry all of them. */
export type PaintChannel = "support" | "seam" | "color" | "fuzzy";
export const PAINT_CHANNELS: PaintChannel[] = ["support", "seam", "color", "fuzzy"];

/**
 * Paint inside one triangle: a value for the whole of it, or its four halves-of-edges children
 * (corner A, corner B, corner C, middle). Values: 0 nothing; support and seam 1 on, 2 off; fuzzy 1; colour the slot from 1.
 */
export type PaintTree = number | [PaintTree, PaintTree, PaintTree, PaintTree];

export type FinePaint = Partial<Record<PaintChannel, Record<string, PaintTree>>>;

/** The deepest split: 4⁷ pieces at most in one triangle. */
const MAX_DEPTH = 7;

export const EMPTY_PAINT: ObjectPaint = { supportEnforce: [], supportBlock: [], seamEnforce: [], seamBlock: [], colors: [] };

export function isEmptyPaint(p: ObjectPaint | undefined): boolean {
  return (
    !p ||
    (p.supportEnforce.length === 0 &&
      p.supportBlock.length === 0 &&
      p.seamEnforce.length === 0 &&
      p.seamBlock.length === 0 &&
      !p.fuzzy?.length &&
      p.colors.length === 0 &&
      !Object.values(p.fine ?? {}).some((byTri) => Object.keys(byTri).length > 0))
  );
}

const centroidCache = new WeakMap<MeshData, Float32Array>();

/** Center of every triangle, in the model's own coordinates. */
export function centroids(mesh: MeshData): Float32Array {
  const cached = centroidCache.get(mesh);
  if (cached) return cached;
  const { positions, indices } = mesh;
  const n = indices.length / 3;
  const out = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]! * 3;
      x += positions[v]!;
      y += positions[v + 1]!;
      z += positions[v + 2]!;
    }
    out[t * 3] = x / 3;
    out[t * 3 + 1] = y / 3;
    out[t * 3 + 2] = z / 3;
  }
  centroidCache.set(mesh, out);
  return out;
}

export type V3 = [number, number, number];

/** Barycentric weights of a triangle's second and third corner. */
type Bary = [number, number];

export function channelOf(mode: PaintMode): PaintChannel {
  if (typeof mode === "object") return "color";
  if (mode === "fuzzy") return "fuzzy";
  return mode.startsWith("support") ? "support" : "seam";
}

export function valueOf(mode: PaintMode): number {
  if (typeof mode === "object") return mode.color;
  return mode.endsWith("Block") ? 2 : 1;
}

export const corner = (mesh: MeshData, tri: number): [V3, V3, V3] => {
  const at = (k: number): V3 => {
    const v = mesh.indices[tri * 3 + k]! * 3;
    return [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!];
  };
  return [at(0), at(1), at(2)];
};

export const point = ([a, b, c]: [V3, V3, V3], [u, v]: Bary): V3 => {
  const w = 1 - u - v;
  return [a[0] * w + b[0] * u + c[0] * v, a[1] * w + b[1] * u + c[1] * v, a[2] * w + b[2] * u + c[2] * v];
};

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist2 = (a: V3, b: V3) => dot(sub(a, b), sub(a, b));

/** Closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5). */
export function closest(p: V3, a: V3, b: V3, c: V3): V3 {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const t = d1 / (d1 - d3);
    return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const t = d2 / (d2 - d6);
    return [a[0] + ac[0] * t, a[1] + ac[1] * t, a[2] + ac[2] * t];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const t = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t, b[2] + (c[2] - b[2]) * t];
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den;
  const w = vc * den;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Corner, corner, corner, middle: the four pieces of a split, in barycentric weights. */
function split([p, q, r]: [Bary, Bary, Bary]): [Bary, Bary, Bary][] {
  const mid = (x: Bary, y: Bary): Bary => [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2];
  const pq = mid(p, q);
  const qr = mid(q, r);
  const rp = mid(r, p);
  return [
    [p, pq, rp],
    [pq, q, qr],
    [rp, qr, r],
    [pq, qr, rp],
  ];
}

const ROOT: [Bary, Bary, Bary] = [
  [0, 0],
  [1, 0],
  [0, 1],
];

/** A shape in the part's own space that paint fills. */
interface Region {
  /** 1 all of the piece is inside, 0 none of it, -1 it has to be split. */
  side: (pts: [V3, V3, V3]) => 1 | 0 | -1;
  has: (p: V3) => boolean;
  /** Pieces this small are not split further, mm. */
  finest: number;
}

const KEYS: Record<PaintChannel, readonly (keyof ObjectPaint)[]> = {
  support: ["supportEnforce", "supportBlock"],
  seam: ["seamEnforce", "seamBlock"],
  color: ["colors"],
  fuzzy: ["fuzzy"],
};

/**
 * One stroke in progress on a part. It keeps a value per triangle, so a dab costs what it
 * touches and not what is already painted; `finish` turns it back into saved paint.
 */
export class PaintStroke {
  /** Triangles this stroke changed: all that has to be drawn again. */
  readonly touched = new Set<number>();
  readonly channel: PaintChannel;
  private readonly value: number;
  private readonly whole: Uint8Array;
  private readonly fine = new Map<number, PaintTree>();

  constructor(
    readonly mesh: MeshData,
    private readonly before: ObjectPaint,
    mode: PaintMode,
  ) {
    this.channel = channelOf(mode);
    this.value = valueOf(mode);
    const n = mesh.indices.length / 3;
    this.whole = wholeValues(before, this.channel, n);
    for (const [t, tree] of Object.entries(before.fine?.[this.channel] ?? {})) if (Number(t) < n) this.fine.set(Number(t), tree);
  }

  /** What is on a triangle now. */
  tree(tri: number): PaintTree {
    return this.fine.get(tri) ?? this.whole[tri] ?? 0;
  }

  private set(tri: number, tree: PaintTree) {
    if (typeof tree === "number") {
      if (this.whole[tri] === tree && !this.fine.has(tri)) return;
      this.whole[tri] = tree;
      this.fine.delete(tri);
    } else {
      this.whole[tri] = 0;
      this.fine.set(tri, tree);
    }
    this.touched.add(tri);
  }

  /** Erasing takes off only what this brush puts on (any colour for the colour brush). */
  private leaf(erase: boolean) {
    return (old: number) => (erase ? (this.channel === "color" || old === this.value ? 0 : old) : this.value);
  }

  /** A dab: a sphere of `radius` around `at`. Triangles it only touches are split until the pieces follow its edge. */
  brush(tris: Iterable<number>, at: V3, radius: number, erase: boolean) {
    const r2 = radius * radius;
    this.region(tris, erase, {
      side: (pts) => (pts.every((q) => dist2(q, at) <= r2) ? 1 : dist2(closest(at, pts[0], pts[1], pts[2]), at) > r2 ? 0 : -1),
      has: (p) => dist2(p, at) <= r2,
      finest: radius / 5,
    });
  }

  /**
   * Everything between two heights, measured along `up` (`up`·p + `offset`). The slicer looks once
   * per layer, at its middle, so a piece that ends within half a layer of a border is not split:
   * layers come out in one colour, and a flat step keeps the colour below it.
   */
  band(tris: Iterable<number>, up: V3, offset: number, from: number, to: number, layer: number, erase: boolean) {
    const slack = layer * 0.45;
    const h = (p: V3) => dot(up, p) + offset;
    this.region(tris, erase, {
      side: ([a, b, c]) => {
        const lo = Math.min(h(a), h(b), h(c));
        const hi = Math.max(h(a), h(b), h(c));
        return hi <= from + slack ? 0 : lo >= from - slack && hi <= to + slack ? 1 : lo >= to - slack ? 0 : -1;
      },
      has: (p) => h(p) >= from && h(p) <= to,
      finest: layer / 2 / (Math.hypot(...up) || 1),
    });
  }

  /** Whole triangles; with `only`, just what has that value now. */
  fill(tris: Iterable<number>, erase: boolean, only?: number) {
    const paint = this.leaf(erase);
    const change = only === undefined ? paint : (v: number) => (v === only ? paint(v) : v);
    for (const tri of tris) this.set(tri, mapLeaves(this.tree(tri), change));
  }

  private region(tris: Iterable<number>, erase: boolean, region: Region) {
    const paint = this.leaf(erase);
    for (const tri of tris) {
      if (tri >= this.whole.length) continue;
      const c = corner(this.mesh, tri);
      const update = (node: PaintTree, piece: [Bary, Bary, Bary], depth: number): PaintTree => {
        const pts = piece.map((b) => point(c, b)) as [V3, V3, V3];
        const side = region.side(pts);
        if (side === 1) return mapLeaves(node, paint);
        if (side === 0) return node;
        const edge = Math.sqrt(Math.max(dist2(pts[0], pts[1]), dist2(pts[1], pts[2]), dist2(pts[2], pts[0])));
        if (depth >= MAX_DEPTH || edge <= region.finest) {
          if (typeof node !== "number") return node;
          const mid: V3 = [(pts[0][0] + pts[1][0] + pts[2][0]) / 3, (pts[0][1] + pts[1][1] + pts[2][1]) / 3, (pts[0][2] + pts[1][2] + pts[2][2]) / 3];
          return region.has(mid) ? paint(node) : node;
        }
        const kids = typeof node === "number" ? [node, node, node, node] : node;
        const pieces = split(piece);
        return collapse(kids.map((k, i) => update(k, pieces[i]!, depth + 1)) as [PaintTree, PaintTree, PaintTree, PaintTree]);
      };
      const old = this.tree(tri);
      const next = update(old, ROOT, 0);
      if (next !== old) this.set(tri, next);
    }
  }

  /** The part's paint with this stroke on it; the same object when nothing changed. */
  finish(): ObjectPaint {
    if (this.touched.size === 0) return this.before;
    return withValues(this.before, this.channel, this.whole, this.fine);
  }
}

/** Value of every triangle painted whole in `channel`. */
export function wholeValues(paint: ObjectPaint | undefined, channel: PaintChannel, count: number): Uint8Array {
  const out = new Uint8Array(count);
  if (!paint) return out;
  if (channel === "color") for (const [t, slot] of paint.colors) out[t] = slot;
  else KEYS[channel].forEach((key, i) => ((paint[key] ?? []) as number[]).forEach((t) => (out[t] = i + 1)));
  return out;
}

/** `before` with one channel replaced by these values. */
export function withValues(before: ObjectPaint, channel: PaintChannel, whole: Uint8Array, fine: ReadonlyMap<number, PaintTree> = new Map()): ObjectPaint {
  const out: ObjectPaint = { ...before };
  if (channel === "color") {
    out.colors = [];
    for (let t = 0; t < whole.length; t++) if (whole[t]) out.colors.push([t, whole[t]!]);
  } else {
    const keys = KEYS[channel] as ("supportEnforce" | "supportBlock")[];
    for (const key of keys) out[key] = [];
    for (let t = 0; t < whole.length; t++) if (whole[t]) out[keys[whole[t]! - 1]!]?.push(t);
  }
  const rest = { ...before.fine };
  delete rest[channel];
  if (fine.size > 0) rest[channel] = Object.fromEntries(fine);
  if (Object.keys(rest).length > 0) out.fine = rest;
  else delete out.fine;
  return out;
}

/** Colour paint with every slot number changed by `move`, when a filament is taken away. */
export function moveSlots(paint: ObjectPaint, move: (slot: number) => number): ObjectPaint {
  const slot = (v: number) => (v === 0 ? 0 : move(v));
  const color = paint.fine?.color;
  return {
    ...paint,
    colors: paint.colors.map(([t, c]) => [t, slot(c)]),
    ...(color ? { fine: { ...paint.fine, color: Object.fromEntries(Object.entries(color).map(([t, tree]) => [t, mapLeaves(tree, slot)])) } } : {}),
  };
}

/** The value at a point of a triangle (weights of its second and third corner). */
export function valueAt(tree: PaintTree, u: number, v: number): number {
  let node = tree;
  while (typeof node !== "number") {
    // Each child covers half the edge: corner A, B, C or the middle, which is upside down.
    if (u >= 0.5) [node, u, v] = [node[1], u * 2 - 1, v * 2];
    else if (v >= 0.5) [node, u, v] = [node[2], u * 2, v * 2 - 1];
    else if (u + v <= 0.5) [node, u, v] = [node[0], u * 2, v * 2];
    // Middle: corners pq (½,0), qr (½,½), rp (0,½).
    else [node, u, v] = [node[3], u * 2 + v * 2 - 1, 1 - u * 2];
  }
  return node;
}

function mapLeaves(node: PaintTree, f: (v: number) => number): PaintTree {
  return typeof node === "number" ? f(node) : collapse(node.map((k) => mapLeaves(k, f)) as [PaintTree, PaintTree, PaintTree, PaintTree]);
}

/** Four equal leaves are one. */
function collapse(kids: [PaintTree, PaintTree, PaintTree, PaintTree]): PaintTree {
  const [a] = kids;
  return typeof a === "number" && kids.every((k) => k === a) ? a : kids;
}

/** Every painted piece of `tree` (the bare ones too with `all`), as barycentric corners with its value. */
export function leaves(tree: PaintTree, all = false): { corners: [Bary, Bary, Bary]; value: number }[] {
  const out: { corners: [Bary, Bary, Bary]; value: number }[] = [];
  const walk = (node: PaintTree, piece: [Bary, Bary, Bary]) => {
    if (typeof node === "number") {
      if (node || all) out.push({ corners: piece, value: node });
      return;
    }
    const pieces = split(piece);
    node.forEach((k, i) => walk(k, pieces[i]!));
  };
  walk(tree, ROOT);
  return out;
}

/**
 * Partial paint as the slicer takes it: [triangle, kind, u₁, v₁, u₂, v₂, u₃, v₃] with the corners'
 * barycentric weights in 1/65535. Kinds: 1 support on, 2 support off, 3 seam on, 4 seam off, 5 fuzzy, 10 + slot colour.
 */
export function finePieces(paint: ObjectPaint | undefined): number[][] {
  const out: number[][] = [];
  for (const channel of PAINT_CHANNELS) {
    for (const [tri, tree] of Object.entries(paint?.fine?.[channel] ?? {})) {
      for (const { corners, value } of leaves(tree)) {
        const kind = channel === "color" ? 10 + value : channel === "support" ? value : channel === "seam" ? 2 + value : 5;
        out.push([Number(tri), kind, ...corners.flatMap(([u, v]) => [Math.round(u * 65535), Math.round(v * 65535)])]);
      }
    }
  }
  return out;
}

const radiusCache = new WeakMap<MeshData, Float32Array>();

/** How far each triangle reaches from its center. */
function reach(mesh: MeshData): Float32Array {
  const cached = radiusCache.get(mesh);
  if (cached) return cached;
  const centers = centroids(mesh);
  const n = mesh.indices.length / 3;
  const out = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const m: V3 = [centers[t * 3]!, centers[t * 3 + 1]!, centers[t * 3 + 2]!];
    const c = corner(mesh, t);
    out[t] = Math.sqrt(Math.max(dist2(c[0], m), dist2(c[1], m), dist2(c[2], m)));
  }
  radiusCache.set(mesh, out);
  return out;
}

/** Triangles a ball of `radius` around `at` may touch (it always has all it does touch), looked for one by one. */
export function trianglesNear(mesh: MeshData, at: V3, radius: number): number[] {
  const centers = centroids(mesh);
  const r = reach(mesh);
  const out: number[] = [];
  for (let t = 0; t < r.length; t++) {
    const dx = centers[t * 3]! - at[0];
    const dy = centers[t * 3 + 1]! - at[1];
    const dz = centers[t * 3 + 2]! - at[2];
    const lim = radius + r[t]!;
    if (dx * dx + dy * dy + dz * dz <= lim * lim) out.push(t);
  }
  return out;
}

/** Every (triangle, slot) with colour on it, whole or in part. */
export function paintedColors(paint: ObjectPaint | undefined): [number, number][] | undefined {
  if (!paint) return undefined;
  const fine = Object.entries(paint.fine?.color ?? {});
  if (fine.length === 0) return paint.colors;
  const out = [...paint.colors];
  for (const [tri, tree] of fine) {
    for (const slot of new Set(leaves(tree).map((l) => l.value))) out.push([Number(tri), slot]);
  }
  return out;
}
