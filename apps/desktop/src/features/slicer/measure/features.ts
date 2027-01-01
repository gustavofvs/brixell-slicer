import type { MeshData } from "../api";
import type { Mat4 } from "../math3d";
import type { V3 } from "../paint";
import type { Topology } from "../painting/topology";

/** What the ruler can hold on to, in plate millimetres. */
export type Feature =
  | { kind: "point"; at: V3 }
  | { kind: "edge"; a: V3; b: V3 }
  /** `normal`: where the face it goes around looks. */
  | { kind: "circle"; center: V3; normal: V3; radius: number }
  /** `skin`: its triangles, nine numbers each, to draw it lit. */
  | { kind: "plane"; at: V3; normal: V3; skin: Float32Array };

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const size = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const far = (a: V3, b: V3) => size(sub(a, b));
export const unit = (a: V3): V3 => {
  const l = size(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cosOf = (deg: number) => Math.cos((deg * Math.PI) / 180);

/** Triangles turned less than this from each other lie on one flat face. */
const FLAT = cosOf(0.5);
/** A curved wall is made of strips that turn less than this from one to the next: the line between two is no edge. */
const SMOOTH = cosOf(25);
/** A round outline turns at most this much at each of its corners (12 sides). */
const ROUND = cosOf(31);
/** Sides a round outline needs to count as one. */
const SIDES = 4;

interface Region {
  tris: number[];
  has: Set<number>;
  /** Outlines of the face: each edge as triangle × 3 + side, one after the other. */
  loops: number[][];
  /** The face as it stands on the plate, kept so it is the same one while the pointer stays on it. */
  skin?: { matrix: Mat4; points: Float32Array };
}

/** A part as the ruler sees it: its mesh, what touches what, and where it stands. */
export interface Solid {
  mesh: MeshData;
  topology: Topology;
  matrix: Mat4;
}

const regions = new WeakMap<Topology, Region[]>();

const normalOf = ({ normals }: Topology, t: number): V3 => [normals[t * 3]!, normals[t * 3 + 1]!, normals[t * 3 + 2]!];

/** The flat face a triangle belongs to. */
function regionOf({ mesh, topology }: Solid, tri: number): Region {
  let known = regions.get(topology);
  if (!known) regions.set(topology, (known = []));
  const old = known.find((r) => r.has.has(tri));
  if (old) return old;

  const n = normalOf(topology, tri);
  const tris = [tri];
  const has = new Set(tris);
  const rim: number[] = [];
  for (let i = 0; i < tris.length; i++)
    for (let e = 0; e < 3; e++) {
      const o = topology.neighbors[tris[i]! * 3 + e]!;
      if (o >= 0 && has.has(o)) continue;
      const flat = o >= 0 && (topology.areas[o] === 0 || dot(normalOf(topology, o), n) >= FLAT);
      if (flat) {
        has.add(o);
        tris.push(o);
      } else rim.push(tris[i]! * 3 + e);
    }

  // The edges of the rim, each after the one it starts from.
  const { positions: p, indices } = mesh;
  const key = (edge: number, end: 0 | 1) => {
    const t = Math.floor(edge / 3);
    const v = indices[t * 3 + (((edge % 3) + end) % 3)]! * 3;
    return `${p[v]! + 0},${p[v + 1]! + 0},${p[v + 2]! + 0}`;
  };
  const from = new Map<string, number[]>();
  for (const edge of rim) {
    const k = key(edge, 0);
    const list = from.get(k);
    if (list) list.push(edge);
    else from.set(k, [edge]);
  }
  const loops: number[][] = [];
  for (const start of rim) {
    const loop: number[] = [];
    let at = key(start, 0);
    for (let list = from.get(at); list?.length; list = from.get(at)) {
      const edge = list.pop()!;
      loop.push(edge);
      at = key(edge, 1);
    }
    if (loop.length > 0) loops.push(loop);
  }
  const region = { tris, has, loops };
  // The last few faces: the pointer goes back and forth between neighbours.
  known.unshift(region);
  if (known.length > 12) known.pop();
  return region;
}

const cornerOf = ({ mesh: { positions: p, indices }, matrix }: Solid, edge: number, end: number): V3 => {
  const v = indices[Math.floor(edge / 3) * 3 + (((edge % 3) + end) % 3)]! * 3;
  return onPlate(matrix, [p[v]!, p[v + 1]!, p[v + 2]!]);
};

const onPlate = ({ elements: e }: Mat4, [x, y, z]: V3): V3 => [
  e[0]! * x + e[4]! * y + e[8]! * z + e[12]!,
  e[1]! * x + e[5]! * y + e[9]! * z + e[13]!,
  e[2]! * x + e[6]! * y + e[10]! * z + e[14]!,
];

/** The circle through three points; null when they are in line. */
function circleThrough(a: V3, b: V3, c: V3): { center: V3; normal: V3; radius: number } | null {
  const [u, v] = [sub(b, a), sub(c, a)];
  const n = cross(u, v);
  const n2 = dot(n, n);
  if (n2 < 1e-12) return null;
  const to = add(cross(n, u), [0, 0, 0]);
  const w = add([to[0] * dot(v, v), to[1] * dot(v, v), to[2] * dot(v, v)], cross(v, n), dot(u, u));
  const center = add(a, w, 1 / (2 * n2));
  return { center, normal: unit(n), radius: far(center, a) };
}

/** The straight line or the circle that an edge of an outline is a piece of. */
function lineOf(solid: Solid, loop: number[], index: number): Feature {
  const points = loop.map((edge) => cornerOf(solid, edge, 0));
  const closed = far(cornerOf(solid, loop.at(-1)!, 1), points[0]!) < 1e-6;
  if (!closed) points.push(cornerOf(solid, loop.at(-1)!, 1));
  const n = points.length;
  const at = (i: number): V3 | undefined => (closed ? points[((i % n) + n) % n] : points[i]);
  const way = (i: number): V3 | null => {
    const [a, b] = [at(i), at(i + 1)];
    return a && b ? unit(sub(b, a)) : null;
  };

  // Straight: as far as the outline keeps going the same way.
  const along = way(index)!;
  let [first, last] = [index, index + 1];
  while (last - first < n && dot(way(last) ?? [0, 0, 0], along) > FLAT) last++;
  while (last - first < n && dot(way(first - 1) ?? [0, 0, 0], along) > FLAT) first--;
  const [a, b] = [at(first)!, at(last)!];
  const edge: Feature = { kind: "edge", a, b };

  // Round: the corners before and after are on the same circle, and keep being.
  for (const third of [at(last + 1), at(first - 1)]) {
    const circle = third && circleThrough(a, b, third);
    if (!circle) continue;
    const slack = 0.005 + circle.radius * 0.002;
    const on = (p: V3 | undefined) => p && Math.abs(far(p, circle.center) - circle.radius) <= slack && Math.abs(dot(sub(p, circle.center), circle.normal)) <= slack;
    const turns = (i: number) => dot(way(i - 1) ?? [0, 0, 0], way(i) ?? [0, 0, 0]) >= ROUND;
    let sides = 1;
    for (let i = last; sides < n && on(at(i + 1)) && turns(i); i++) sides++;
    for (let i = first; sides < n && on(at(i - 1)) && turns(i); i--) sides++;
    if (sides >= SIDES) return { kind: "circle", ...circle };
  }
  return edge;
}

/** Whether a face is one of the strips of a curved wall: nothing flat there for a person. */
function isStrip(solid: Solid, region: Region): boolean {
  const { topology } = solid;
  const areaOf = (r: Region) => r.tris.reduce((sum, t) => sum + topology.areas[t]!, 0);
  let longest = { length: 0, across: -1 };
  for (const edge of region.loops.flat()) {
    const across = topology.neighbors[edge]!;
    if (across < 0 || dot(normalOf(topology, across), normalOf(topology, Math.floor(edge / 3))) < SMOOTH) continue;
    const length = far(cornerOf(solid, edge, 0), cornerOf(solid, edge, 1));
    if (length > longest.length) longest = { length, across };
  }
  return longest.across >= 0 && areaOf(regionOf(solid, longest.across)) > 0.3 * areaOf(region);
}

const back = (n: V3): V3 => [-n[0], -n[1], -n[2]];

/** Where a triangle looks, on the plate. */
function outOf(solid: Solid, tri: number): V3 {
  const [a, b, c] = [0, 1, 2].map((k) => cornerOf(solid, tri * 3, k)) as [V3, V3, V3];
  const n = unit(cross(sub(b, a), sub(c, a)));
  // Mirrored parts turn their triangles inside out.
  return solid.matrix.determinant() < 0 ? back(n) : n;
}

/** The middle of an edge, closest to `p`. */
export function onSegment(p: V3, a: V3, b: V3): V3 {
  const d = sub(b, a);
  return add(a, d, Math.min(1, Math.max(0, dot(sub(p, a), d) / (dot(d, d) || 1))));
}

/** What is under the pointer at point `p` of a triangle: a corner, an edge or a circle closer than `reach` mm, else the face. */
export function featureAt(solid: Solid, tri: number, p: V3, reach: number): Feature {
  const { topology, mesh, matrix } = solid;
  const region = regionOf(solid, tri);
  let near: { loop: number[]; index: number; edge: number; far: number } | null = null;
  for (const loop of region.loops)
    loop.forEach((edge, index) => {
      const across = topology.neighbors[edge]!;
      if (across >= 0 && dot(normalOf(topology, across), normalOf(topology, Math.floor(edge / 3))) >= SMOOTH) return;
      const d = far(p, onSegment(p, cornerOf(solid, edge, 0), cornerOf(solid, edge, 1)));
      if (d <= reach && (!near || d < near.far)) near = { loop, index, edge, far: d };
    });
  if (near) {
    const { loop, index, edge } = near as { loop: number[]; index: number; edge: number };
    let line = lineOf(solid, loop, index);
    let flat = tri;
    const across = topology.neighbors[edge]!;
    if (line.kind === "edge" && across >= 0) {
      // On a curved wall the circle is the outline of the face next to it.
      const side = [0, 1, 2].map((e) => across * 3 + e).find((e) => topology.neighbors[e] === Math.floor(edge / 3))!;
      const other = regionOf(solid, across).loops.find((l) => l.includes(side));
      const there = other && lineOf(solid, other, other.indexOf(side));
      if (there?.kind === "circle") [line, flat] = [there, across];
    }
    if (line.kind === "edge") {
      const end = far(p, line.a) < far(p, line.b) ? line.a : line.b;
      if (far(p, end) <= Math.min(reach, far(line.a, line.b) / 3)) return { kind: "point", at: end };
    }
    // A circle looks where its face does: three points of it alone can't tell.
    return line.kind === "circle" && dot(line.normal, outOf(solid, flat)) < 0 ? { ...line, normal: back(line.normal) } : line;
  }
  if (isStrip(solid, region)) return { kind: "point", at: p };
  if (region.skin?.matrix !== matrix) {
    const points = new Float32Array(region.tris.length * 9);
    const { positions: q, indices } = mesh;
    region.tris.forEach((t, i) => {
      for (let c = 0; c < 3; c++) {
        const v = indices[t * 3 + c]! * 3;
        points.set(onPlate(matrix, [q[v]!, q[v + 1]!, q[v + 2]!]), i * 9 + c * 3);
      }
    });
    region.skin = { matrix, points };
  }
  return { kind: "plane", at: p, normal: outOf(solid, tri), skin: region.skin.points };
}
