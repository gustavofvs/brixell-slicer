import type { MeshData } from "../api";
import type { V3 } from "../paint";

/** Which triangles touch which, and which way each one faces. */
export interface Topology {
  count: number;
  /** Triangle across each edge (3 per triangle, edge k from corner k to k + 1); -1 where there is none. */
  neighbors: Int32Array;
  /** Unit normal per triangle; zero for a triangle with no area. */
  normals: Float32Array;
  areas: Float32Array;
}

const cache = new WeakMap<MeshData, Topology>();
const building = new WeakMap<MeshData, Promise<Topology>>();

/** Time a long job may hold the window before giving it a turn. */
const TURN_MS = 8;

/** Runs a job that yields now and then, letting the window breathe in between. */
export async function inTurns<T>(job: Generator<void, T>): Promise<T> {
  for (;;) {
    const until = performance.now() + TURN_MS;
    do {
      const step = job.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
    await new Promise((done) => setTimeout(done, 0));
  }
}

/** Slots of a hash table for `n` keys: a power of two, at most half full. */
const tableSize = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(4, n * 2)));

function* build(mesh: MeshData): Generator<void, Topology> {
  const { positions, indices } = mesh;
  const count = Math.floor(indices.length / 3);

  // Corners drawn apart (sharp edges have a vertex per side) are one point here.
  const vertices = positions.length / 3;
  const weld = new Uint32Array(vertices);
  const bits = new Int32Array(new Float32Array(positions).map((x) => x + 0).buffer);
  {
    const size = tableSize(vertices);
    const table = new Int32Array(size).fill(-1);
    for (let v = 0; v < vertices; v++) {
      if (v % 50_000 === 49_999) yield;
      const x = bits[v * 3]!;
      const y = bits[v * 3 + 1]!;
      const z = bits[v * 3 + 2]!;
      let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
      h = (h ^ (h >>> 15)) & (size - 1);
      for (;;) {
        const o = table[h]!;
        if (o < 0) {
          table[h] = v;
          weld[v] = v;
          break;
        }
        if (bits[o * 3] === x && bits[o * 3 + 1] === y && bits[o * 3 + 2] === z) {
          weld[v] = o;
          break;
        }
        h = (h + 1) & (size - 1);
      }
    }
  }

  const normals = new Float32Array(count * 3);
  const areas = new Float32Array(count);
  const neighbors = new Int32Array(count * 3).fill(-1);
  const size = tableSize(count * 1.5);
  const table = new Int32Array(size).fill(-1);
  for (let t = 0; t < count; t++) {
    if (t % 20_000 === 19_999) yield;
    const [i, j, k] = [indices[t * 3]! * 3, indices[t * 3 + 1]! * 3, indices[t * 3 + 2]! * 3];
    const ux = positions[j]! - positions[i]!;
    const uy = positions[j + 1]! - positions[i + 1]!;
    const uz = positions[j + 2]! - positions[i + 2]!;
    const vx = positions[k]! - positions[i]!;
    const vy = positions[k + 1]! - positions[i + 1]!;
    const vz = positions[k + 2]! - positions[i + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    areas[t] = len / 2;
    if (len > 1e-12) {
      normals[t * 3] = nx / len;
      normals[t * 3 + 1] = ny / len;
      normals[t * 3 + 2] = nz / len;
    }
    for (let e = 0; e < 3; e++) {
      const p = weld[indices[t * 3 + e]!]!;
      const q = weld[indices[t * 3 + ((e + 1) % 3)]!]!;
      if (p === q) continue;
      const lo = Math.min(p, q);
      const hi = Math.max(p, q);
      let h = Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663);
      h = (h ^ (h >>> 15)) & (size - 1);
      for (;;) {
        const other = table[h]!;
        if (other < 0) {
          table[h] = t * 3 + e;
          break;
        }
        const ot = Math.floor(other / 3);
        const op = weld[indices[other]!]!;
        const oq = weld[indices[ot * 3 + (((other % 3) + 1) % 3)]!]!;
        if (Math.min(op, oq) === lo && Math.max(op, oq) === hi) {
          // The first two triangles of an edge are neighbours; a third one stays on its own.
          if (neighbors[other]! < 0) {
            neighbors[other] = t;
            neighbors[t * 3 + e] = ot;
          }
          break;
        }
        h = (h + 1) & (size - 1);
      }
    }
  }
  return { count, neighbors, normals, areas };
}

/** The part's topology, or null while it is worked out in the background (`ready` is called at the end). */
export function topologyIfReady(mesh: MeshData, ready?: () => void): Topology | null {
  const known = cache.get(mesh);
  if (known) return known;
  void topologyOf(mesh).then(() => ready?.());
  return null;
}

export function topologyOf(mesh: MeshData): Promise<Topology> {
  const known = cache.get(mesh);
  if (known) return Promise.resolve(known);
  let job = building.get(mesh);
  if (!job) {
    job = inTurns(build(mesh)).then((topology) => {
      cache.set(mesh, topology);
      return topology;
    });
    building.set(mesh, job);
  }
  return job;
}

/** Triangles of a region, in a list and as a mask. */
export interface TriangleSet {
  tris: Uint32Array;
  has: Uint8Array;
}

/**
 * The surface around `seed` up to the edges sharper than `maxAngle` degrees, and only over
 * triangles `accept` lets in. 180° is everything joined to it.
 */
export function flood(topology: Topology, seed: number, maxAngle: number, accept: (tri: number) => boolean): TriangleSet {
  const { count, neighbors, normals } = topology;
  const has = new Uint8Array(count);
  const queue = new Uint32Array(count);
  const limit = maxAngle >= 180 ? -2 : Math.cos((maxAngle * Math.PI) / 180);
  let size = 0;
  queue[size++] = seed;
  has[seed] = 1;
  for (let at = 0; at < size; at++) {
    const t = queue[at]!;
    const flat = isFlat(normals, t);
    for (let e = 0; e < 3; e++) {
      const o = neighbors[t * 3 + e]!;
      if (o < 0 || has[o] || !accept(o)) continue;
      const cos = normals[t * 3]! * normals[o * 3]! + normals[t * 3 + 1]! * normals[o * 3 + 1]! + normals[t * 3 + 2]! * normals[o * 3 + 2]!;
      // A triangle with no area faces nowhere: it never ends a surface.
      if (cos < limit && !flat && !isFlat(normals, o)) continue;
      has[o] = 1;
      queue[size++] = o;
    }
  }
  return { tris: queue.slice(0, size), has };
}

const isFlat = (n: Float32Array, t: number) => n[t * 3] === 0 && n[t * 3 + 1] === 0 && n[t * 3 + 2] === 0;

/** Of `tris`, those that do not face away from `normal`: a brush on one side of a thin wall leaves the other side alone. */
export function facing(mesh: MeshData, tris: Iterable<number>, normal: V3): number[] {
  const { positions: p, indices } = mesh;
  const out: number[] = [];
  for (const t of tris) {
    const [i, j, k] = [indices[t * 3]! * 3, indices[t * 3 + 1]! * 3, indices[t * 3 + 2]! * 3];
    const ux = p[j]! - p[i]!;
    const uy = p[j + 1]! - p[i + 1]!;
    const uz = p[j + 2]! - p[i + 2]!;
    const vx = p[k]! - p[i]!;
    const vy = p[k + 1]! - p[i + 1]!;
    const vz = p[k + 2]! - p[i + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const along = nx * normal[0] + ny * normal[1] + nz * normal[2];
    if (along >= -0.2 * Math.hypot(nx, ny, nz)) out.push(t);
  }
  return out;
}
