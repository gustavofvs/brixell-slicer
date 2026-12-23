import type { MeshData } from "../api";
import { centroids } from "../paint";
import { NearestPoint } from "./nearest";
import { inTurns, topologyOf, type Topology } from "./topology";

/** How finely a part is divided: big shapes, or down to small details. */
export type PartsLevel = 0 | 1 | 2;

/** The shapes a part is made of (a head, a letter, a handle), at three levels of detail. */
export interface Parts {
  /** For each level, coarse to fine, the shape every triangle belongs to (0, 1, 2…). */
  labels: [Uint16Array, Uint16Array, Uint16Array];
  counts: [number, number, number];
}

/** At most this many shapes at each level, coarse to fine. */
const MOST = [5, 12, 30] as const;
/** A valley shallower than this (radians) never divides a shape. */
const SHALLOW = 0.16;
/** Joining two shapes for less than this much more than the last two is the same decision. */
const TWIN = 1.03;
/** Shapes smaller than this share of the surface join a neighbour: nothing a nozzle can show. */
const TINY = 0.0004;
/** A flat face at least this share of the surface is one patch: a border never runs across it. */
const FACE = 0.004;
/** How far (cosine) the triangles of a flat face may turn from its first one: 5°. */
const FLAT = 0.9962;
/** Patches the surface is first cut into. */
const PATCHES = 360;

/**
 * Finds the shapes of a part. People see one shape end and another begin where the surface
 * turns inward (a neck, the foot of a letter), so the borders follow those valleys: patches
 * grow over the surface without crossing them and are then joined, shallowest border first.
 */
function* build(mesh: MeshData, topology: Topology): Generator<void, Parts> {
  const { count, neighbors, areas } = topology;
  const centers = centroids(mesh);
  let total = 0;
  for (let t = 0; t < count; t++) total += areas[t]!;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < centers.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, centers[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, centers[i]!);
  }
  const diagonal = Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) || 1;
  // The stretch of surface over which a bend counts as one valley.
  const reach = diagonal * 0.03;
  yield;

  // Smoothed directions, so the grain of a scanned or sculpted mesh is not taken for valleys. Real edges stay.
  let normals = topology.normals;
  const edge = Math.sqrt((total / Math.max(1, count)) * 2.3);
  const passes = Math.min(40, Math.round((reach / edge) ** 2 / 3));
  for (let i = 0; i < passes; i++) {
    const next = new Float32Array(normals.length);
    for (let t = 0; t < count; t++) {
      if (t % 50_000 === 49_999) yield;
      let x = normals[t * 3]! * areas[t]!;
      let y = normals[t * 3 + 1]! * areas[t]!;
      let z = normals[t * 3 + 2]! * areas[t]!;
      for (let e = 0; e < 3; e++) {
        const o = neighbors[t * 3 + e]!;
        if (o < 0) continue;
        const cos = normals[t * 3]! * normals[o * 3]! + normals[t * 3 + 1]! * normals[o * 3 + 1]! + normals[t * 3 + 2]! * normals[o * 3 + 2]!;
        if (cos < 0.6) continue;
        x += normals[o * 3]! * areas[o]!;
        y += normals[o * 3 + 1]! * areas[o]!;
        z += normals[o * 3 + 2]! * areas[o]!;
      }
      const len = Math.hypot(x, y, z) || 1;
      next[t * 3] = x / len;
      next[t * 3 + 1] = y / len;
      next[t * 3 + 2] = z / len;
    }
    normals = next;
  }

  // Bend across every edge, in radians: positive in a valley, negative over a ridge.
  const bend = new Float32Array(count * 3);
  // What crossing an edge costs a growing patch: the way, and much more for turning into a valley.
  const step = new Float32Array(count * 3);
  for (let t = 0; t < count; t++) {
    if (t % 50_000 === 49_999) yield;
    for (let e = 0; e < 3; e++) {
      const o = neighbors[t * 3 + e]!;
      if (o < t) continue;
      const dx = centers[o * 3]! - centers[t * 3]!;
      const dy = centers[o * 3 + 1]! - centers[t * 3 + 1]!;
      const dz = centers[o * 3 + 2]! - centers[t * 3 + 2]!;
      const d = Math.hypot(dx, dy, dz) || 1e-6;
      const back = [0, 1, 2].find((k) => neighbors[o * 3 + k] === t)!;
      const cos = normals[t * 3]! * normals[o * 3]! + normals[t * 3 + 1]! * normals[o * 3 + 1]! + normals[t * 3 + 2]! * normals[o * 3 + 2]!;
      const angle = Math.acos(Math.min(1, Math.max(-1, cos)));
      const inward = dx * (normals[t * 3]! - normals[o * 3]!) + dy * (normals[t * 3 + 1]! - normals[o * 3 + 1]!) + dz * (normals[t * 3 + 2]! - normals[o * 3 + 2]!);
      const size = Math.max(angle, Math.min((angle / d) * reach, 1.5));
      // Sharp folds stop a patch at once.
      const value = inward <= 0 ? -size : angle > 0.6 ? 10 + angle : size;
      bend[t * 3 + e] = bend[o * 3 + back] = value;
      step[t * 3 + e] = step[o * 3 + back] = d + (inward > 0 ? angle * reach * 3 : 0);
    }
  }

  // Areas closed in by sharp folds: each gets patches of its own, so a small letter is never missed.
  const zone = new Int32Array(count).fill(-1);
  const zoneArea: number[] = [];
  const queue = new Uint32Array(count);
  for (let s = 0; s < count; s++) {
    if (zone[s]! >= 0) continue;
    const id = zoneArea.length;
    let area = 0;
    let size = 0;
    queue[size++] = s;
    zone[s] = id;
    for (let at = 0; at < size; at++) {
      const t = queue[at]!;
      area += areas[t]!;
      for (let e = 0; e < 3; e++) {
        const o = neighbors[t * 3 + e]!;
        if (o >= 0 && zone[o]! < 0 && bend[t * 3 + e]! < 10) {
          zone[o] = id;
          queue[size++] = o;
        }
      }
    }
    zoneArea.push(area);
  }
  yield;

  // Seeds spread evenly by area inside each zone, then patches grow from all of them at once.
  const patch = new Int32Array(count).fill(-1);
  const cost = new Float32Array(count).fill(Infinity);
  const heap = new Heap();
  let patches = 0;
  {
    // Flat faces first, from the biggest triangles on: those are where they are.
    const big = Uint32Array.from({ length: count }, (_, t) => t).filter((t) => areas[t]! > total * FACE * 0.02);
    big.sort((a, b) => areas[b]! - areas[a]!);
    yield;
    const real = topology.normals;
    const tried = new Int32Array(count).fill(-1);
    for (const s of big) {
      if (tried[s]! >= 0) continue;
      let area = 0;
      let size = 0;
      queue[size++] = s;
      tried[s] = s;
      for (let at = 0; at < size; at++) {
        const t = queue[at]!;
        area += areas[t]!;
        for (let e = 0; e < 3; e++) {
          const o = neighbors[t * 3 + e]!;
          if (o < 0 || tried[o] === s || patch[o]! >= 0) continue;
          if (real[s * 3]! * real[o * 3]! + real[s * 3 + 1]! * real[o * 3 + 1]! + real[s * 3 + 2]! * real[o * 3 + 2]! < FLAT) continue;
          tried[o] = s;
          queue[size++] = o;
        }
      }
      if (area < total * FACE) continue;
      const id = patches++;
      for (let at = 0; at < size; at++) {
        const t = queue[at]!;
        patch[t] = id;
        cost[t] = 0;
        heap.push(0, t);
      }
    }
    yield;
    const every = zoneArea.map((a) => a / Math.max(1, Math.ceil((PATCHES * a) / total)));
    const walked = zoneArea.map((_, i) => every[i]! / 2);
    const first = new Int32Array(zoneArea.length).fill(-1);
    const seeded = new Uint8Array(zoneArea.length);
    const seed = (t: number) => {
      patch[t] = patches++;
      cost[t] = 0;
      heap.push(0, t);
      seeded[zone[t]!] = 1;
    };
    for (let t = 0; t < count; t++) {
      const z = zone[t]!;
      if (patch[t]! >= 0) {
        seeded[z] = 1;
        continue;
      }
      if (first[z]! < 0) first[z] = t;
      walked[z]! += areas[t]!;
      if (walked[z]! >= every[z]! && every[z]! > 0) {
        walked[z] = walked[z]! % every[z]!;
        seed(t);
      }
    }
    first.forEach((t, z) => !seeded[z] && t >= 0 && seed(t));
  }
  let steps = 0;
  // Broken meshes can fold so that a triangle is reached from no seed: it starts a patch of its own.
  for (let start = -1; start < count; start++) {
    if (start >= 0) {
      if (patch[start]! >= 0) continue;
      patch[start] = patches++;
      cost[start] = 0;
      heap.push(0, start);
    }
    while (heap.size > 0) {
      if (++steps % 20_000 === 0) yield;
      const [c, t] = heap.pop();
      if (c > cost[t]!) continue;
      for (let e = 0; e < 3; e++) {
        const o = neighbors[t * 3 + e]!;
        if (o < 0 || bend[t * 3 + e]! >= 10) continue;
        const next = c + step[t * 3 + e]!;
        if (next < cost[o]!) {
          cost[o] = next;
          patch[o] = patch[t]!;
          heap.push(next, o);
        }
      }
    }
  }
  yield;

  // Borders between patches: how long and how deep.
  const area = new Float64Array(patches);
  const links: Map<number, { length: number; depth: number }>[] = Array.from({ length: patches }, () => new Map());
  for (let t = 0; t < count; t++) {
    const a = patch[t]!;
    area[a]! += areas[t]!;
    for (let e = 0; e < 3; e++) {
      const o = neighbors[t * 3 + e]!;
      if (o < 0 || patch[o] === a) continue;
      const b = patch[o]!;
      const length = edgeLength(mesh, t, e);
      const s = bend[t * 3 + e]!;
      const depth = s >= 10 ? 1.5 : Math.max(0, Math.min(1.5, s));
      const link = links[a]!.get(b);
      if (link) {
        link.length += length;
        link.depth += depth * length;
      } else links[a]!.set(b, { length, depth: depth * length });
    }
  }

  const parent = Int32Array.from({ length: patches }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  // Loose bodies never join: only the shapes that could are counted against the limit.
  let alive = patches - bodies(links) + 1;
  const price = (a: number, b: number) => {
    const link = links[a]!.get(b)!;
    const small = Math.min(area[a]!, area[b]!) / total;
    const depth = link.length > 0 ? link.depth / link.length : 0;
    // Crumbs go first, each to the neighbour it flows into best.
    if (small < TINY) return depth - 2;
    // A small shape needs a clearer border to stand on its own; with none, the smallest join first.
    return Math.max(0, depth) * Math.min(1, (small / 0.03) ** 0.5) + 0.01 * Math.sqrt(small);
  };
  const versions = new Uint32Array(patches);
  const merges = new Heap();
  const pairs: [number, number, number, number][] = [];
  const offer = (a: number, b: number) => merges.push(price(a, b), pairs.push([a, b, versions[a]!, versions[b]!]) - 1);
  for (let a = 0; a < patches; a++) for (const b of links[a]!.keys()) if (a < b) offer(a, b);

  // Straightens ragged borders: a triangle goes with most of the edges around it, valleys counting less.
  const smooth = (l: Uint16Array) => {
    for (let pass = 0; pass < 12; pass++) {
      let changed = 0;
      for (let t = 0; t < count; t++) {
        const [a, b, c] = [0, 1, 2].map((e) => {
          const o = neighbors[t * 3 + e]!;
          return o < 0 || bend[t * 3 + e]! >= 10 ? -1 : l[o]!;
        }) as [number, number, number];
        const wins = a >= 0 && (a === b || a === c) ? a : b >= 0 && b === c ? b : -1;
        if (wins >= 0 && wins !== l[t]) {
          l[t] = wins;
          changed++;
        }
      }
      if (changed === 0) break;
    }
  };

  const labels: Uint16Array[] = [];
  const counts: number[] = [];
  const save = () => {
    // Biggest shape first, so 0 is always the body.
    const roots = Array.from({ length: patches }, (_, i) => i).filter((i) => parent[i] === i).sort((a, b) => area[b]! - area[a]!);
    const name = new Map(roots.map((r, i) => [r, Math.min(i, 65_535)]));
    const out = new Uint16Array(count);
    for (let t = 0; t < count; t++) out[t] = name.get(root(patch[t]!))!;
    smooth(out);
    labels.unshift(out);
    counts.unshift(Math.min(roots.length, 65_536));
  };
  let level = MOST.length - 1;
  let last = 0;
  while (merges.size > 0 && level >= 0) {
    if (++steps % 2_000 === 0) yield;
    const [p, at] = merges.pop();
    const [a, b, va, vb] = pairs[at]!;
    if (versions[a] !== va || versions[b] !== vb || parent[a] !== a || parent[b] !== b) continue;
    // Twins (two eyes, four wheels) cost the same to join: a level never stops between them.
    while (level >= 0 && p > SHALLOW && p > last * TWIN && alive <= MOST[level]!) {
      save();
      level--;
    }
    if (level < 0) break;
    last = p;
    parent[b] = a;
    alive--;
    area[a]! += area[b]!;
    versions[a]!++;
    links[a]!.delete(b);
    for (const [c, link] of links[b]!) {
      if (c === a) continue;
      links[c]!.delete(b);
      const mine = links[a]!.get(c);
      const joined = mine ? { length: mine.length + link.length, depth: mine.depth + link.depth } : link;
      links[a]!.set(c, joined);
      links[c]!.set(a, joined);
    }
    links[b]!.clear();
    for (const c of links[a]!.keys()) offer(a, c);
  }
  while (labels.length < MOST.length) save();
  return { labels: labels as Parts["labels"], counts: counts as Parts["counts"] };
}

/** How many groups of patches do not touch each other. */
function bodies(links: Map<number, unknown>[]): number {
  const seen = new Uint8Array(links.length);
  let found = 0;
  for (let s = 0; s < links.length; s++) {
    if (seen[s]) continue;
    found++;
    const stack = [s];
    seen[s] = 1;
    while (stack.length > 0)
      for (const o of links[stack.pop()!]!.keys())
        if (!seen[o]) {
          seen[o] = 1;
          stack.push(o);
        }
  }
  return found;
}

function edgeLength({ positions, indices }: MeshData, t: number, e: number): number {
  const i = indices[t * 3 + e]! * 3;
  const j = indices[t * 3 + ((e + 1) % 3)]! * 3;
  return Math.hypot(positions[j]! - positions[i]!, positions[j + 1]! - positions[i + 1]!, positions[j + 2]! - positions[i + 2]!);
}

/** Smallest key first. */
class Heap {
  private keys: number[] = [];
  private items: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, item: number) {
    const { keys, items } = this;
    let i = keys.length;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (keys[up]! <= key) break;
      keys[i] = keys[up]!;
      items[i] = items[up]!;
      i = up;
    }
    keys[i] = key;
    items[i] = item;
  }
  pop(): [number, number] {
    const { keys, items } = this;
    const top: [number, number] = [keys[0]!, items[0]!];
    const key = keys.pop()!;
    const item = items.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[i] = keys[c]!;
        items[i] = items[c]!;
        i = c;
      }
      keys[i] = key;
      items[i] = item;
    }
    return top;
  }
}

const known = new WeakMap<MeshData, Parts>();
const working = new WeakMap<MeshData, Promise<Parts>>();

/** Up to this many triangles a part is looked at whole (a second or two in the background): the light copy bends flat walls. */
const WHOLE = 300_000;

/** The mesh of a part its shapes are looked for on. */
export const lookedAt = (light: MeshData, full: MeshData) => (full.indices.length / 3 <= WHOLE ? full : light);

/** The shapes of a mesh that is not too dense. */
export function partsOf(mesh: MeshData): Promise<Parts> {
  let job = working.get(mesh);
  if (!job) {
    job = topologyOf(mesh)
      .then((topology) => inTurns(build(mesh, topology)))
      .then((parts) => {
        known.set(mesh, parts);
        return parts;
      });
    working.set(mesh, job);
  }
  return job;
}

/** The shapes of `full`, worked out on `small`, its light copy, when it is very dense. */
export function partsFrom(small: MeshData, full: MeshData): Promise<Parts> {
  const light = lookedAt(small, full);
  if (light === full) return partsOf(full);
  let job = working.get(full);
  if (!job) {
    job = partsOf(light)
      .then((parts) => inTurns(carry(light, full, parts)))
      .then((parts) => {
        known.set(full, parts);
        return parts;
      });
    working.set(full, job);
  }
  return job;
}

export const partsIfReady = (mesh: MeshData): Parts | null => known.get(mesh) ?? null;

function* carry(light: MeshData, full: MeshData, parts: Parts): Generator<void, Parts> {
  const { points, of } = spread(light);
  yield;
  const near = new NearestPoint(points);
  const centers = centroids(full);
  const count = centers.length / 3;
  const labels = parts.labels.map(() => new Uint16Array(count));
  yield;
  for (let t = 0; t < count; t++) {
    if (t % 5_000 === 4_999) yield;
    const from = of[near.find(centers[t * 3]!, centers[t * 3 + 1]!, centers[t * 3 + 2]!)]!;
    labels.forEach((l, i) => (l[t] = parts.labels[i]![from]!));
  }
  return { labels: labels as Parts["labels"], counts: parts.counts };
}

/**
 * Points all over the surface, as close together everywhere. The light copy has huge triangles on
 * flat walls: their centres alone are far from most of the wall and gave it to the wrong shape.
 */
function spread(mesh: MeshData, most = 120_000): { points: Float32Array; of: Uint32Array } {
  const { positions: p, indices } = mesh;
  const count = indices.length / 3;
  const area = new Float32Array(count);
  let total = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [indices[t * 3]! * 3, indices[t * 3 + 1]! * 3, indices[t * 3 + 2]! * 3];
    const [ux, uy, uz] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const [vx, vy, vz] = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    area[t] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    total += area[t]!;
  }
  // Long thin triangles are cut along their length, so rows and columns are counted apart.
  const gap = Math.sqrt(total / most) || 1;
  const points: number[] = [];
  const of: number[] = [];
  for (let t = 0; t < count; t++) {
    // The longest side is walked in columns; each column goes up to the opposite corner.
    let k = 0;
    let base = 0;
    for (let e = 0; e < 3; e++) {
      const length = edgeLength(mesh, t, e);
      if (length > base) [k, base] = [e, length];
    }
    const at = (e: number) => indices[t * 3 + ((k + e) % 3)]! * 3;
    const [a, b, c] = [at(0), at(1), at(2)];
    const rows = Math.max(1, Math.round((2 * area[t]!) / (base || 1) / gap));
    for (let r = 0; r < rows; r++) {
      const w = rows === 1 ? 1 / 3 : (r + 0.5) / rows;
      const columns = Math.max(1, Math.round((base * (1 - w)) / gap));
      for (let i = 0; i < columns; i++) {
        const v = ((i + 0.5) / columns) * (1 - w);
        const u = 1 - w - v;
        for (let x = 0; x < 3; x++) points.push(p[a + x]! * u + p[b + x]! * v + p[c + x]! * w);
        of.push(t);
      }
    }
  }
  return { points: Float32Array.from(points), of: Uint32Array.from(of) };
}
