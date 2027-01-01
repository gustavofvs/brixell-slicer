import type { MeshData } from "../api";
import { closest, corner, EMPTY_PAINT, isEmptyPaint, valueAt, wholeValues, withValues, type ObjectPaint, type PaintChannel, type PaintTree, type V3 } from "../paint";
import { inTurns } from "./topology";

/** A painted part where it stood on the plate (`matrix` is column-major, mesh → plate). */
export interface Painted {
  mesh: MeshData;
  matrix: ArrayLike<number>;
  paint: ObjectPaint;
}

/** Two surfaces this close are the same one: only rounding moved it, mm. */
const SAME = 0.02;
/** Painted edges are followed down to pieces this small, mm, or this many splits. */
const FINEST = 0.4;
const DEPTH = 7;
const CHANNELS: PaintChannel[] = ["support", "seam", "color"];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const far = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const unit = ([a, b, c]: [V3, V3, V3]): V3 => {
  const n = cross(sub(b, a), sub(c, a));
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
};

/** Finds the triangle of a surface that goes through a point. */
class Surface {
  private readonly min: V3 = [Infinity, Infinity, Infinity];
  private readonly cell: number;
  private readonly dims: V3;
  private readonly cells = new Map<number, number[]>();

  constructor(private readonly mesh: MeshData) {
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    const { positions, indices } = mesh;
    for (let i = 0; i < positions.length; i++) {
      const k = i % 3;
      this.min[k] = Math.min(this.min[k]!, positions[i]! - SAME);
      max[k] = Math.max(max[k]!, positions[i]! + SAME);
    }
    const size = sub(max, this.min);
    const count = indices.length / 3;
    this.cell = Math.max(...size) / Math.min(256, Math.max(1, Math.sqrt(count / 4)));
    this.dims = size.map((s) => Math.floor(s / this.cell) + 1) as V3;
  }

  /** Puts the triangles in the cells they may touch. */
  *fill(): Generator<void> {
    const count = this.mesh.indices.length / 3;
    for (let t = 0; t < count; t++) {
      if (t % 2000 === 1999) yield;
      const c = corner(this.mesh, t);
      const [lo, hi] = [-SAME, SAME].map((pad, end) => c[0].map((_, k) => this.at(Math[end ? "max" : "min"](c[0][k]!, c[1][k]!, c[2][k]!) + pad, k)) as V3) as [V3, V3];
      for (let z = lo[2]; z <= hi[2]; z++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let x = lo[0]; x <= hi[0]; x++) {
            const i = x + this.dims[0] * (y + this.dims[1] * z);
            const list = this.cells.get(i);
            if (list) list.push(t);
            else this.cells.set(i, [t]);
          }
    }
  }

  private at(v: number, k: number) {
    return Math.min(this.dims[k]! - 1, Math.max(0, Math.floor((v - this.min[k]!) / this.cell)));
  }

  /** The triangle under `p` that faces along `n`, or -1 when `p` is on no old face, such as on the cut. */
  find(p: V3, n: V3): number {
    let best = -1;
    let near = SAME;
    for (const t of this.cells.get(this.at(p[0], 0) + this.dims[0] * (this.at(p[1], 1) + this.dims[1] * this.at(p[2], 2))) ?? []) {
      const c = corner(this.mesh, t);
      const d = far(closest(p, ...c), p);
      // A mirrored part has its faces inside out, so the sign does not matter.
      if (d < near && Math.abs(dot(unit(c), n)) > 0.95) {
        near = d;
        best = t;
      }
    }
    return best;
  }

  holds(t: number, p: V3): boolean {
    return far(closest(p, ...corner(this.mesh, t)), p) < SAME;
  }

  /** Where `p` is in a triangle: the weights of its second and third corner. */
  weights(t: number, p: V3): [number, number] {
    const [a, b, c] = corner(this.mesh, t);
    const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)];
    const [d00, d01, d11, d20, d21] = [dot(ab, ab), dot(ab, ac), dot(ac, ac), dot(ap, ab), dot(ap, ac)];
    const den = d00 * d11 - d01 * d01 || 1;
    return [(d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den];
  }
}

function placed({ positions, indices }: MeshData, m: ArrayLike<number>): MeshData {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = m[k]! * positions[i]! + m[4 + k]! * positions[i + 1]! + m[8 + k]! * positions[i + 2]! + m[12 + k]!;
  return { positions: out, indices };
}

interface Source {
  surface: Surface;
  whole: Record<PaintChannel, Uint8Array>;
  paint: ObjectPaint;
}

function* carry(sources: Source[], to: MeshData): Generator<void, ObjectPaint> {
  const count = to.indices.length / 3;
  const whole = CHANNELS.map(() => new Uint8Array(count));
  const fine = CHANNELS.map(() => new Map<number, PaintTree>());
  let reads = 0;
  for (let t = 0; t < count; t++) {
    const c = corner(to, t);
    const n = unit(c);
    const find = (p: V3): [Source, number] | null => {
      reads++;
      for (const s of sources) {
        const at = s.surface.find(p, n);
        if (at >= 0) return [s, at];
      }
      return null;
    };
    const center = (a: V3, b: V3, d: V3): V3 => [(a[0] + b[0] + d[0]) / 3, (a[1] + b[1] + d[1]) / 3, (a[2] + b[2] + d[2]) / 3];
    for (const [i, channel] of CHANNELS.entries()) {
      const tree = (s: Source, at: number): PaintTree => s.paint.fine?.[channel]?.[at] ?? s.whole[channel][at] ?? 0;
      const read = (a: V3, b: V3, d: V3, depth: number): PaintTree => {
        const p = center(a, b, d);
        const on = find(p);
        // Most triangles are an old one, or a piece of it, painted all alike.
        if (on) {
          const old = tree(...on);
          if (typeof old === "number" && [a, b, d].every((q) => on[0].surface.holds(on[1], q))) return old;
        } else if (![a, b, d].some(find)) return 0;
        if (depth >= DEPTH || Math.max(far(a, b), far(b, d), far(d, a)) <= FINEST) return on ? valueAt(tree(...on), ...on[0].surface.weights(on[1], p)) : 0;
        const [ab, bd, da] = [mid(a, b), mid(b, d), mid(d, a)];
        const kids = [read(a, ab, da, depth + 1), read(ab, b, bd, depth + 1), read(da, bd, d, depth + 1), read(ab, bd, da, depth + 1)] as [PaintTree, PaintTree, PaintTree, PaintTree];
        return typeof kids[0] === "number" && kids.every((k) => k === kids[0]) ? kids[0] : kids;
      };
      if (!sources.some((s) => s.whole[channel].length > 0)) continue;
      const got = read(...c, 0);
      if (typeof got === "number") whole[i]![t] = got;
      else fine[i]!.set(t, got);
    }
    if (reads > 400) {
      reads = 0;
      yield;
    }
  }
  return CHANNELS.reduce((paint, channel, i) => withValues(paint, channel, whole[i]!, fine[i]!), EMPTY_PAINT);
}

/** Nothing at all when the channel is unpainted. */
function values(paint: ObjectPaint, channel: PaintChannel, count: number): Uint8Array {
  const all = wholeValues(paint, channel, count);
  return paint.fine?.[channel] || all.some((v) => v > 0) ? all : new Uint8Array(0);
}

/**
 * The paint of parts on what was made out of them: halves of a cut, loose pieces, parts
 * joined together. Every face that was there before keeps its support, seam and colour
 * paint; new faces, such as the cut itself, have none. `to` gives the new meshes, each
 * with the matrix that puts it back where the parts were on the plate.
 */
export async function carryPaint(from: Painted[], to: { mesh: MeshData; matrix?: ArrayLike<number> }[]): Promise<(ObjectPaint | undefined)[]> {
  const painted = from.filter((s) => !isEmptyPaint(s.paint));
  if (painted.length === 0) return to.map(() => undefined);
  const sources: Source[] = [];
  for (const { mesh, matrix, paint } of painted) {
    const surface = new Surface(placed(mesh, matrix));
    await inTurns(surface.fill());
    const count = mesh.indices.length / 3;
    sources.push({ surface, paint, whole: { support: values(paint, "support", count), seam: values(paint, "seam", count), color: values(paint, "color", count) } });
  }
  const out: (ObjectPaint | undefined)[] = [];
  for (const { mesh, matrix } of to) {
    const paint = await inTurns(carry(sources, matrix ? placed(mesh, matrix) : mesh));
    out.push(isEmptyPaint(paint) ? undefined : paint);
  }
  return out;
}
