import type { MeshData } from "./api";

/** What the paint brush does: support on or off, seam on or off, or a filament slot (from 1). */
export type PaintMode = "supportEnforce" | "supportBlock" | "seamEnforce" | "seamBlock" | { color: number };

/** Painted triangles of a part, by index into its mesh. */
export interface ObjectPaint {
  supportEnforce: number[];
  supportBlock: number[];
  seamEnforce: number[];
  seamBlock: number[];
  /** (triangle, filament slot from 1). */
  colors: [number, number][];
  /** Triangles painted in part only: the brush split them so a small spot on a big face stays small. Keyed by channel, then triangle. */
  fine?: FinePaint;
}

/** Support, seam and colour paint are independent: a triangle can carry all three. */
export type PaintChannel = "support" | "seam" | "color";

/**
 * Paint inside one triangle: a value for the whole of it, or its four halves-of-edges children
 * (corner A, corner B, corner C, middle). Values: 0 nothing; support and seam 1 on, 2 off; colour the slot from 1.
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

/** Triangles whose center is within `radius` of `p` (model coordinates), plus the one hit. `near` is that list when the caller already has it. */
export function underBrush(centers: Float32Array, p: [number, number, number], radius: number, hit?: number, near?: number[] | null): number[] {
  const out: number[] = hit !== undefined ? [hit] : [];
  if (near) {
    for (const t of near) if (t !== hit) out.push(t);
    return out;
  }
  const r2 = radius * radius;
  for (let t = 0; t * 3 < centers.length; t++) {
    const dx = centers[t * 3]! - p[0];
    const dy = centers[t * 3 + 1]! - p[1];
    const dz = centers[t * 3 + 2]! - p[2];
    if (dx * dx + dy * dy + dz * dz <= r2 && t !== hit) out.push(t);
  }
  return out;
}

/** Paint after a stroke: `erase` takes the mode's paint off those triangles instead. Support on/off and seam on/off exclude each other. */
export function applyStroke(paint: ObjectPaint, mode: PaintMode, tris: number[], erase: boolean): ObjectPaint {
  if (tris.length === 0) return paint;
  const hit = new Set(tris);
  const without = (list: number[]) => list.filter((t) => !hit.has(t));
  const withAll = (list: number[]) => [...without(list), ...hit].sort((a, b) => a - b);
  if (typeof mode === "object") {
    const kept = paint.colors.filter(([t]) => !hit.has(t));
    const colors = erase ? kept : [...kept, ...[...hit].map((t) => [t, mode.color] as [number, number])].sort((a, b) => a[0] - b[0]);
    return { ...paint, colors };
  }
  const other: Record<string, keyof ObjectPaint> = {
    supportEnforce: "supportBlock",
    supportBlock: "supportEnforce",
    seamEnforce: "seamBlock",
    seamBlock: "seamEnforce",
  };
  const opposite = other[mode] as "supportEnforce" | "supportBlock" | "seamEnforce" | "seamBlock";
  if (erase) return { ...paint, [mode]: without(paint[mode]) };
  return { ...paint, [mode]: withAll(paint[mode]), [opposite]: without(paint[opposite]) };
}

type V3 = [number, number, number];

/** Where one dab of the brush landed on a part, in the part's own coordinates. */
export interface BrushDab {
  mesh: MeshData;
  at: V3;
  radius: number;
}
/** Barycentric weights of a triangle's second and third corner. */
type Bary = [number, number];

function channelOf(mode: PaintMode): PaintChannel {
  if (typeof mode === "object") return "color";
  return mode.startsWith("support") ? "support" : "seam";
}

function valueOf(mode: PaintMode): number {
  if (typeof mode === "object") return mode.color;
  return mode.endsWith("Enforce") ? 1 : 2;
}

/** The whole-triangle value of `tri` in `channel`. */
function wholeValue(paint: ObjectPaint, channel: PaintChannel, tri: number): number {
  if (channel === "color") return paint.colors.find(([t]) => t === tri)?.[1] ?? 0;
  const [on, off] = channel === "support" ? (["supportEnforce", "supportBlock"] as const) : (["seamEnforce", "seamBlock"] as const);
  if (paint[on].includes(tri)) return 1;
  if (paint[off].includes(tri)) return 2;
  return 0;
}

/** `paint` with `tri` set to `value` as a whole in `channel` (0 clears), and no partial paint there. */
function setWhole(paint: ObjectPaint, channel: PaintChannel, tri: number, value: number): ObjectPaint {
  let out: ObjectPaint;
  if (channel === "color") {
    const kept = paint.colors.filter(([t]) => t !== tri);
    out = { ...paint, colors: value ? [...kept, [tri, value] as [number, number]].sort((a, b) => a[0] - b[0]) : kept };
  } else {
    const [on, off] = channel === "support" ? (["supportEnforce", "supportBlock"] as const) : (["seamEnforce", "seamBlock"] as const);
    const drop = (l: number[]) => l.filter((t) => t !== tri);
    const add = (l: number[]) => [...drop(l), tri].sort((a, b) => a - b);
    out = { ...paint, [on]: value === 1 ? add(paint[on]) : drop(paint[on]), [off]: value === 2 ? add(paint[off]) : drop(paint[off]) };
  }
  return setTree(out, channel, tri, undefined);
}

function setTree(paint: ObjectPaint, channel: PaintChannel, tri: number, tree: PaintTree | undefined): ObjectPaint {
  const byTri = paint.fine?.[channel];
  if (tree === undefined && !byTri?.[tri]) return paint;
  const next = { ...(byTri ?? {}) };
  if (tree === undefined) delete next[tri];
  else next[tri] = tree;
  return { ...paint, fine: { ...paint.fine, [channel]: next } };
}

const corner = (mesh: MeshData, tri: number): [V3, V3, V3] => {
  const at = (k: number): V3 => {
    const v = mesh.indices[tri * 3 + k]! * 3;
    return [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!];
  };
  return [at(0), at(1), at(2)];
};

const point = ([a, b, c]: [V3, V3, V3], [u, v]: Bary): V3 => {
  const w = 1 - u - v;
  return [a[0] * w + b[0] * u + c[0] * v, a[1] * w + b[1] * u + c[1] * v, a[2] * w + b[2] * u + c[2] * v];
};

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist2 = (a: V3, b: V3) => dot(sub(a, b), sub(a, b));

/** Closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5). */
function closest(p: V3, a: V3, b: V3, c: V3): V3 {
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

/**
 * One dab of the brush, a sphere of `radius` around `at` (model coordinates), over `tris`.
 * Triangles inside the sphere are painted whole; those it only touches are split into smaller
 * pieces until the pieces follow the brush's edge to about a fifth of its radius.
 */
export function applyBrush(paint: ObjectPaint, mode: PaintMode, mesh: MeshData, tris: number[], at: V3, radius: number, erase: boolean): ObjectPaint {
  const channel = channelOf(mode);
  const value = valueOf(mode);
  const r2 = radius * radius;
  const finest = radius / 5;
  // Erasing takes off only what this brush puts on (any colour for the colour brush).
  const paintLeaf = (old: number) => (erase ? (channel === "color" || old === value ? 0 : old) : value);
  let out = paint;
  for (const tri of new Set(tris)) {
    if (tri * 3 >= mesh.indices.length) continue;
    const c = corner(mesh, tri);
    const p = closest(at, c[0], c[1], c[2]);
    if (dist2(p, at) > r2) continue;
    const tree = out.fine?.[channel]?.[tri] ?? wholeValue(out, channel, tri);
    const update = (node: PaintTree, piece: [Bary, Bary, Bary], depth: number): PaintTree => {
      const pts = piece.map((b) => point(c, b)) as [V3, V3, V3];
      if (pts.every((q) => dist2(q, at) <= r2)) return typeof node === "number" ? paintLeaf(node) : mapLeaves(node, paintLeaf);
      if (dist2(closest(at, pts[0], pts[1], pts[2]), at) > r2) return node;
      const edge = Math.sqrt(Math.max(dist2(pts[0], pts[1]), dist2(pts[1], pts[2]), dist2(pts[2], pts[0])));
      if (depth >= MAX_DEPTH || edge <= finest) {
        if (typeof node !== "number") return node;
        const mid: V3 = [(pts[0][0] + pts[1][0] + pts[2][0]) / 3, (pts[0][1] + pts[1][1] + pts[2][1]) / 3, (pts[0][2] + pts[1][2] + pts[2][2]) / 3];
        return dist2(mid, at) <= r2 ? paintLeaf(node) : node;
      }
      const kids = typeof node === "number" ? [node, node, node, node] : node;
      const pieces = split(piece);
      const next = kids.map((k, i) => update(k, pieces[i]!, depth + 1)) as [PaintTree, PaintTree, PaintTree, PaintTree];
      return collapse(next);
    };
    const next = update(tree, ROOT, 0);
    out = typeof next === "number" ? setWhole(out, channel, tri, next) : setTree(setWhole(out, channel, tri, 0), channel, tri, next);
  }
  return out;
}

function mapLeaves(node: PaintTree, f: (v: number) => number): PaintTree {
  return typeof node === "number" ? f(node) : collapse(node.map((k) => mapLeaves(k, f)) as [PaintTree, PaintTree, PaintTree, PaintTree]);
}

/** Four equal leaves are one. */
function collapse(kids: [PaintTree, PaintTree, PaintTree, PaintTree]): PaintTree {
  const [a] = kids;
  return typeof a === "number" && kids.every((k) => k === a) ? a : kids;
}

/** Every painted piece of `tree`, as barycentric corners with its value. */
export function leaves(tree: PaintTree): { corners: [Bary, Bary, Bary]; value: number }[] {
  const out: { corners: [Bary, Bary, Bary]; value: number }[] = [];
  const walk = (node: PaintTree, piece: [Bary, Bary, Bary]) => {
    if (typeof node === "number") {
      if (node) out.push({ corners: piece, value: node });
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
 * barycentric weights in 1/65535. Kinds: 1 support on, 2 support off, 3 seam on, 4 seam off, 10 + slot colour.
 */
export function finePieces(paint: ObjectPaint | undefined): number[][] {
  const out: number[][] = [];
  for (const channel of ["support", "seam", "color"] as const) {
    for (const [tri, tree] of Object.entries(paint?.fine?.[channel] ?? {})) {
      for (const { corners, value } of leaves(tree)) {
        const kind = channel === "color" ? 10 + value : channel === "support" ? value : 2 + value;
        out.push([Number(tri), kind, ...corners.flatMap(([u, v]) => [Math.round(u * 65535), Math.round(v * 65535)])]);
      }
    }
  }
  return out;
}

/** Painted pieces of `paint` for drawing: model-space triangles with their channel and value. */
export function finePositions(mesh: MeshData, paint: ObjectPaint, channels: PaintChannel[]): { pts: [V3, V3, V3]; tri: number; channel: PaintChannel; value: number }[] {
  const out: { pts: [V3, V3, V3]; tri: number; channel: PaintChannel; value: number }[] = [];
  for (const channel of channels) {
    for (const [key, tree] of Object.entries(paint.fine?.[channel] ?? {})) {
      const tri = Number(key);
      if (tri * 3 >= mesh.indices.length) continue;
      const c = corner(mesh, tri);
      for (const { corners, value } of leaves(tree)) out.push({ pts: corners.map((b) => point(c, b)) as [V3, V3, V3], tri, channel, value });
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

/** Triangles bigger than the brush that it touches though their centers are far: the ones a split helps. Only scanned on light meshes, where faces are big. */
export function bigTrianglesNear(mesh: MeshData, at: V3, radius: number): number[] {
  const n = mesh.indices.length / 3;
  if (n > 200_000) return [];
  const centers = centroids(mesh);
  const r = reach(mesh);
  const out: number[] = [];
  for (let t = 0; t < n; t++) {
    if (r[t]! <= radius) continue;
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
