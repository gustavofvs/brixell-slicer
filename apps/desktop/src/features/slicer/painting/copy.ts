import type { MeshData } from "../api";
import { corner, EMPTY_PAINT, isEmptyPaint, point, valueAt, wholeValues, withValues, type ObjectPaint, type PaintTree, type V3 } from "../paint";
import { NearestPoint } from "./nearest";
import { inTurns } from "./topology";

/**
 * Whether two meshes are the same shape triangle by triangle, so paint goes from one to the
 * other as it is: a copy made here, or the same file opened again (it may sit elsewhere).
 */
export function sameShape(a: MeshData, b: MeshData): boolean {
  if (a.positions === b.positions && a.indices === b.indices) return true;
  if (a.positions.length !== b.positions.length || a.indices.length !== b.indices.length) return false;
  const [dx, dy, dz] = [0, 1, 2].map((k) => (b.positions[k] ?? 0) - (a.positions[k] ?? 0)) as V3;
  const off = [dx, dy, dz];
  // A part's size decides how much rounding is still the same point.
  let size = 0;
  for (let i = 0; i < a.positions.length; i += 3) size = Math.max(size, Math.abs(a.positions[i]! - a.positions[0]!), Math.abs(a.positions[i + 2]! - a.positions[2]!));
  const near = Math.max(1e-4, size * 1e-5);
  for (let i = 0; i < a.positions.length; i++) if (Math.abs(b.positions[i]! - a.positions[i]! - off[i % 3]!) > near) return false;
  for (let i = 0; i < a.indices.length; i++) if (a.indices[i] !== b.indices[i]) return false;
  return true;
}

interface Box {
  min: V3;
  size: V3;
}

function boxOf({ positions }: MeshData): Box {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const k = i % 3;
    min[k] = Math.min(min[k]!, positions[i]!);
    max[k] = Math.max(max[k]!, positions[i]!);
  }
  return { min, size: max.map((m, k) => Math.max(1e-6, m - min[k]!)) as V3 };
}

/** Points per part the colours are read from. */
const SAMPLES = 60_000;
/** Splits of a big triangle of the painted part. */
const DEPTH = 5;

/** Points all over the painted part, in its box from 0 to 1, with the colour at each. */
function* sample(mesh: MeshData, paint: ObjectPaint): Generator<void, { points: Float32Array; values: Uint8Array }> {
  const count = mesh.indices.length / 3;
  const whole = wholeValues(paint, "color", count);
  const fine = paint.fine?.color ?? {};
  const box = boxOf(mesh);
  const areas = new Float32Array(count);
  let total = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = corner(mesh, t);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as V3;
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as V3;
    areas[t] = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    total += areas[t]!;
  }
  yield;
  const points: number[] = [];
  const values: number[] = [];
  for (let t = 0; t < count; t++) {
    if (t % 10_000 === 9_999) yield;
    const tree = fine[t] ?? whole[t]!;
    // A grid of n × n halves over the triangle, as many as its share of the surface.
    const n = Math.max(1, Math.min(96, Math.round(Math.sqrt((areas[t]! / total) * SAMPLES))), typeof tree === "number" ? 1 : 12);
    const c = corner(mesh, t);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n - i; j++) {
        const u = (i + 1 / 3) / n;
        const v = (j + 1 / 3) / n;
        const p = point(c, [u, v]);
        for (let k = 0; k < 3; k++) points.push((p[k]! - box.min[k]!) / box.size[k]!);
        values.push(valueAt(tree, u, v));
      }
  }
  return { points: new Float32Array(points), values: Uint8Array.from(values) };
}

function* project(from: MeshData, paint: ObjectPaint, to: MeshData): Generator<void, ObjectPaint> {
  const { points, values } = yield* sample(from, paint);
  const near = new NearestPoint(points);
  yield;
  const box = boxOf(to);
  const longest = Math.max(...box.size);
  let reads = 0;
  const at = (p: V3) => {
    reads++;
    const i = near.find((p[0] - box.min[0]) / box.size[0], (p[1] - box.min[1]) / box.size[1], (p[2] - box.min[2]) / box.size[2]);
    return i < 0 ? 0 : values[i]!;
  };
  const count = to.indices.length / 3;
  const whole = new Uint8Array(count);
  const fine = new Map<number, PaintTree>();
  const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const far = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const read = (a: V3, b: V3, c: V3, depth: number): PaintTree => {
    const center: V3 = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    const edge = Math.max(far(a, b), far(b, c), far(c, a));
    if (depth >= DEPTH || edge < longest / 60) return at(center);
    const [ab, bc, ca] = [mid(a, b), mid(b, c), mid(c, a)];
    const kids = [read(a, ab, ca, depth + 1), read(ab, b, bc, depth + 1), read(ca, bc, c, depth + 1), read(ab, bc, ca, depth + 1)] as [PaintTree, PaintTree, PaintTree, PaintTree];
    return typeof kids[0] === "number" && kids.every((k) => k === kids[0]) ? kids[0] : kids;
  };
  for (let t = 0; t < count; t++) {
    // A box is a dozen triangles with a thousand reads each, so the reads decide the pauses.
    if (reads > 200) {
      reads = 0;
      yield;
    }
    const tree = read(...corner(to, t), 0);
    if (typeof tree === "number") whole[t] = tree;
    else fine.set(t, tree);
  }
  return withValues(EMPTY_PAINT, "color", whole, fine);
}

/**
 * The paint of one part for another. The same shape takes all of it as it is. A different one
 * takes the colours only, each place from the same place in the painted part's box, so a
 * bigger, smaller or slightly changed version comes out painted alike.
 */
export async function paintFor(from: MeshData, paint: ObjectPaint | undefined, to: MeshData): Promise<ObjectPaint | undefined> {
  if (!paint || isEmptyPaint(paint)) return undefined;
  if (sameShape(from, to)) return paint;
  const next = await inTurns(project(from, paint, to));
  return isEmptyPaint(next) ? undefined : next;
}
