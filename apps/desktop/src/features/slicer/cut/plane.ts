import { Mat4, Quat, Vec3, type Vec3Like } from "../math3d";

/**
 * The cut tool's numbers. A plane has a frame of its own: it goes through `at`
 * and its local Z, after `turn`, points to the upper half (A). Grooves and
 * connectors sit in that frame, so they move and turn with the plane.
 */
export interface CutPlane {
  at: [number, number, number];
  /** Quaternion x, y, z, w from the plane's frame to the plate. */
  turn: [number, number, number, number];
}

export type Placing = "keep" | "onCut" | "flip";
export type ConnectorKind = "plug" | "dowel" | "snap";
export type ConnectorShape = "triangle" | "square" | "hexagon" | "circle";

/** What every connector of a cut is made with (`Connector` in crates/mesh/src/cut.rs). */
export interface ConnectorLook {
  kind: ConnectorKind;
  shape: ConnectorShape;
  tapered: boolean;
  angle: number;
  /** Across its corners; the diameter of a round one. */
  size: number;
  /** Into each half. */
  depth: number;
  sizeTolerance: number;
  depthTolerance: number;
  /** Snaps: how far the bulge sticks out, as a share of the radius, and the slot's width as a share of the size. */
  bulge: number;
  slot: number;
}

export interface Connector extends ConnectorLook {
  x: number;
  y: number;
}

export interface Groove {
  depth: number;
  width: number;
  flapAngle: number;
  grooveAngle: number;
  tolerance: number;
}

export type Joint = { kind: "none" } | ({ kind: "dovetail" } & Groove) | { kind: "connectors"; list: Connector[]; pinsOnUpper: boolean };

/** A cut as the slicer takes it. */
export interface CutOptions {
  origin: [number, number, number];
  rotation: [number, number, number, number];
  /** null throws the half away. */
  upper: Placing | null;
  lower: Placing | null;
  joint: Joint;
}

export const LOOKS: Record<ConnectorKind, ConnectorLook> = {
  plug: { kind: "plug", shape: "circle", tapered: false, angle: 0, size: 5, depth: 5, sizeTolerance: 0.1, depthTolerance: 0.2, bulge: 0, slot: 0 },
  dowel: { kind: "dowel", shape: "circle", tapered: false, angle: 0, size: 5, depth: 5, sizeTolerance: 0.1, depthTolerance: 0.2, bulge: 0, slot: 0 },
  // Long and split wide enough for plastic to bend without breaking.
  snap: { kind: "snap", shape: "circle", tapered: false, angle: 0, size: 8, depth: 10, sizeTolerance: 0.1, depthTolerance: 0.2, bulge: 0.1, slot: 0.3 },
};

/** Keeps the plane off the very ends, where one half would be paper thin. */
export const MARGIN = 0.2;
/** Plastic left around a hole, mm. */
export const WALL = 0.8;
const DEG = Math.PI / 180;

/** A plate-to-frame row: how far a point is along one of the plane's axes. */
type Row = [number, number, number, number];

/** The plane's X, Y and Z on the plate. */
export function axesOf({ turn: [x, y, z, w] }: CutPlane): [Vec3, Vec3, Vec3] {
  const q = new Quat(x, y, z, w);
  return [new Vec3(1, 0, 0).applyQuat(q), new Vec3(0, 1, 0).applyQuat(q), new Vec3(0, 0, 1).applyQuat(q)];
}

const rowsOf = (plane: CutPlane): Row[] => axesOf(plane).map((v) => [v.x, v.y, v.z, -(v.x * plane.at[0] + v.y * plane.at[1] + v.z * plane.at[2])]);

/** Where a point of the plane's frame is on the plate. */
export function toPlate(plane: CutPlane, x: number, y: number, z = 0): [number, number, number] {
  const [u, v, n] = axesOf(plane);
  return [plane.at[0] + u.x * x + v.x * y + n.x * z, plane.at[1] + u.y * x + v.y * y + n.y * z, plane.at[2] + u.z * x + v.z * y + n.z * z];
}

/** Matrix (column-major) that takes a half as the cut gives it back to where it was on the plate. */
export function backToPlate({ origin, rotation }: Pick<CutOptions, "origin" | "rotation">, side: "upper" | "lower", how: Placing): number[] {
  const flip = how === "flip" || (how === "onCut" && side === "lower") ? -1 : 1;
  const [u, v, n] = how === "onCut" ? axesOf({ at: origin, turn: rotation }) : [new Vec3(1, 0, 0), new Vec3(0, 1, 0), new Vec3(0, 0, 1)];
  const at = how === "onCut" ? origin : [0, 0, 0];
  return [u.x, u.y, u.z, 0, v.x * flip, v.y * flip, v.z * flip, 0, n.x * flip, n.y * flip, n.z * flip, 0, ...at, 1];
}

/** Degrees around the plate's X, then Y, then Z: lay a plane over with X or Y, then swing it with Z. */
export function anglesOf({ turn: [x, y, z, w] }: CutPlane): [number, number, number] {
  const clean = (r: number) => Math.round((r / DEG) * 100) / 100 + 0;
  const up = 2 * (x * z - w * y);
  if (Math.abs(up) > 0.999999) return [0, up < 0 ? 90 : -90, clean(up < 0 ? -2 * Math.atan2(x, w) : 2 * Math.atan2(x, w))];
  return [
    clean(Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y))),
    clean(Math.asin(-up)),
    clean(Math.atan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z))),
  ];
}

export function turnFrom([rx, ry, rz]: [number, number, number]): CutPlane["turn"] {
  const q = Quat.fromEulerXYZ(rx * DEG, 0, 0)
    .multiplyLeft(Quat.fromEulerXYZ(0, ry * DEG, 0))
    .multiplyLeft(Quat.fromEulerXYZ(0, 0, rz * DEG));
  return [q.x, q.y, q.z, q.w];
}

/** Lying flat, standing across the front, and standing along the side. */
export const PRESETS = { flat: [0, 0, 0], front: [90, 0, 0], side: [90, 0, 90] } as const satisfies Record<string, [number, number, number]>;

/** The same plane with its halves swapped. */
export function swapSides(plane: CutPlane): CutPlane {
  const [x, y, z, w] = plane.turn;
  // Half a turn around its own X first.
  return { at: plane.at, turn: [w, z, -y, -x] };
}

export const isFlat = (plane: CutPlane) => Math.abs(Math.abs(axesOf(plane)[2].z) - 1) < 1e-6;

/** A plane standing on a line drawn on the screen, seen from `eye` along the two rays at its ends. */
export function planeFromLine(eye: Vec3Like, a: Vec3Like, b: Vec3Like, middle: [number, number, number]): CutPlane | null {
  const cross = (p: Vec3Like, q: Vec3Like) => new Vec3(p.y * q.z - p.z * q.y, p.z * q.x - p.x * q.z, p.x * q.y - p.y * q.x);
  const n = cross(a, b);
  if (Math.hypot(n.x, n.y, n.z) < 1e-6) return null;
  n.normalize();
  // A is the half on top, or the one in front when the plane stands up.
  if (n.z < -1e-3 || (Math.abs(n.z) <= 1e-3 && n.y > 0)) [n.x, n.y, n.z] = [-n.x, -n.y, -n.z];
  const along = new Vec3(b.x - a.x, b.y - a.y, b.z - a.z);
  const off = along.dot(n);
  const x = new Vec3(along.x - n.x * off, along.y - n.y * off, along.z - n.z * off).normalize();
  const y = cross(n, x);
  const far = (middle[0] - eye.x) * n.x + (middle[1] - eye.y) * n.y + (middle[2] - eye.z) * n.z;
  return { at: [middle[0] - n.x * far, middle[1] - n.y * far, middle[2] - n.z * far], turn: fromAxes(x, y, n) };
}

function fromAxes(x: Vec3, y: Vec3, z: Vec3): CutPlane["turn"] {
  const t = x.x + y.y + z.z;
  let q: [number, number, number, number];
  if (t > 0) q = [y.z - z.y, z.x - x.z, x.y - y.x, 1 + t];
  else if (x.x > y.y && x.x > z.z) q = [1 + x.x - y.y - z.z, x.y + y.x, z.x + x.z, y.z - z.y];
  else if (y.y > z.z) q = [x.y + y.x, 1 - x.x + y.y - z.z, y.z + z.y, z.x - x.z];
  else q = [z.x + x.z, y.z + z.y, 1 - x.x - y.y + z.z, x.y - y.x];
  const len = Math.hypot(...q);
  return q.map((v) => v / len) as CutPlane["turn"];
}

/** A mesh where it stands on the plate; `hollow` takes its shape out of the others. */
export interface Body {
  positions: Float32Array;
  indices: Uint32Array;
  matrix: Mat4;
  hollow: boolean;
}

/** What a plane meets in a part, in the plane's frame. */
export interface Section {
  /** Outline of each body as x0, y0, x1, y1 after one another. */
  outlines: { lines: Float32Array; hollow: boolean }[];
  /** The whole part in the plane's frame; x and y only where it is crossed. */
  min: [number, number, number];
  max: [number, number, number];
}

/** How far the part reaches on both sides of the plane. */
export function reachOf(bodies: Body[], plane: CutPlane): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const rows = rowsOf(plane);
  for (const b of bodies) {
    if (b.hollow) continue;
    const m = rows.map((r) => combine(r, b.matrix));
    for (let i = 0; i < b.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const r = m[k]!;
        const v = r[0] * b.positions[i]! + r[1] * b.positions[i + 1]! + r[2] * b.positions[i + 2]! + r[3];
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
  }
  return { min, max };
}

const combine = (r: Row, { elements: e }: Mat4): Row =>
  [0, 4, 8, 12].map((c) => r[0] * e[c]! + r[1] * e[c + 1]! + r[2] * e[c + 2]! + (c === 12 ? r[3] : 0)) as Row;

/** The outline a plane, moved `up` along its own Z, draws on a part. */
export function sectionOf(bodies: Body[], plane: CutPlane, up = 0): Section {
  const rows = rowsOf(plane);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const outlines = bodies.map(({ positions: p, indices, matrix, hollow }) => {
    const [rx, ry, rz] = rows.map((r) => combine(r, matrix)) as [Row, Row, Row];
    const side = new Float32Array(p.length / 3);
    for (let i = 0, v = 0; i < p.length; i += 3, v++) {
      const d = rz[0] * p[i]! + rz[1] * p[i + 1]! + rz[2] * p[i + 2]! + rz[3] - up;
      side[v] = d;
      if (d < min[2]) min[2] = d;
      if (d > max[2]) max[2] = d;
    }
    const lines: number[] = [];
    const cross = (a: number, b: number) => {
      const t = side[a]! / (side[a]! - side[b]!);
      const at = (k: number) => p[a * 3 + k]! + (p[b * 3 + k]! - p[a * 3 + k]!) * t;
      const [x, y, z] = [at(0), at(1), at(2)];
      const u = rx[0] * x + rx[1] * y + rx[2] * z + rx[3];
      const v = ry[0] * x + ry[1] * y + ry[2] * z + ry[3];
      lines.push(u, v);
      min[0] = Math.min(min[0], u);
      max[0] = Math.max(max[0], u);
      min[1] = Math.min(min[1], v);
      max[1] = Math.max(max[1], v);
    };
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]!;
      const b = indices[i + 1]!;
      const c = indices[i + 2]!;
      const ua = side[a]! > 0;
      const ub = side[b]! > 0;
      const uc = side[c]! > 0;
      if (ua === ub && ub === uc) continue;
      if (ua !== ub) cross(Math.min(a, b), Math.max(a, b));
      if (ub !== uc) cross(Math.min(b, c), Math.max(b, c));
      if (uc !== ua) cross(Math.min(c, a), Math.max(c, a));
    }
    return { lines: Float32Array.from(lines), hollow };
  });
  return { outlines, min, max };
}

export const isEmpty = (s: Section) => s.outlines.every((o) => o.hollow || o.lines.length === 0);

/** Whether a point of the plane is inside the part. */
export function insideOf(s: Section, x: number, y: number): boolean {
  let solid = false;
  for (const { lines, hollow } of s.outlines) {
    if (!hollow && solid) continue;
    let odd = false;
    for (let i = 0; i < lines.length; i += 4) {
      const ay = lines[i + 1]!;
      const by = lines[i + 3]!;
      if (ay > y !== by > y && x < ((lines[i + 2]! - lines[i]!) * (y - ay)) / (by - ay) + lines[i]!) odd = !odd;
    }
    if (odd && hollow) return false;
    solid ||= odd;
  }
  return solid;
}

/** From a point of the plane to the nearest outline. Edges buried in another body count too, so a place is never called free by mistake. */
export function edgeDistance(s: Section, x: number, y: number): number {
  let best = Infinity;
  for (const { lines } of s.outlines)
    for (let i = 0; i < lines.length; i += 4) {
      const dx = lines[i + 2]! - lines[i]!;
      const dy = lines[i + 3]! - lines[i + 1]!;
      const len = dx * dx + dy * dy;
      const t = len > 0 ? Math.min(1, Math.max(0, ((x - lines[i]!) * dx + (y - lines[i + 1]!) * dy) / len)) : 0;
      const d = (x - lines[i]! - t * dx) ** 2 + (y - lines[i + 1]! - t * dy) ** 2;
      if (d < best) best = d;
    }
  return Math.sqrt(best);
}

const CORNERS: Record<ConnectorShape, number> = { triangle: 3, square: 4, hexagon: 6, circle: 48 };
export const cornersOf = (k: ConnectorLook) => (k.kind === "snap" ? 48 : CORNERS[k.shape]);

/** Room a connector takes on the cut face, from its middle (`Connector::reach` in Rust). */
export function connectorReach(k: ConnectorLook): number {
  return k.size / 2 + k.sizeTolerance / Math.cos(Math.PI / cornersOf(k)) + (k.kind === "snap" ? (k.bulge * k.size) / 2 : 0);
}

/** Why a connector can't be where it is: off the face, on another one, or through the other side. */
export type Misfit = "edge" | "near" | "depth";

/** The part's outline at the cut and, on demand, as deep as the connectors go. */
export interface Face {
  section: Section;
  at: (up: number) => Section;
}

export function faceOf(bodies: Body[], plane: CutPlane, section = sectionOf(bodies, plane)): Face {
  const known = new Map<number, Section>();
  return {
    section,
    at: (up) => {
      const key = Math.round(up * 100) / 100;
      const found = known.get(key) ?? sectionOf(bodies, plane, key);
      known.set(key, found);
      return found;
    },
  };
}

const holds = (s: Section, x: number, y: number, room: number) => insideOf(s, x, y) && edgeDistance(s, x, y) >= room;

export function misfitOf(face: Face, k: Connector, others: Connector[], pinsOnUpper: boolean): Misfit | null {
  const reach = connectorReach(k);
  if (!holds(face.section, k.x, k.y, reach + WALL)) return "edge";
  if (others.some((o) => o !== k && Math.hypot(o.x - k.x, o.y - k.y) < reach + connectorReach(o) + WALL)) return "near";
  const deep = k.depth + k.depthTolerance + WALL;
  const holes = k.kind === "dowel" ? [deep, -deep] : [pinsOnUpper ? -deep : deep];
  return holes.some((up) => !holds(face.at(up), k.x, k.y, reach)) ? "depth" : null;
}

/** Steps of the grid the free places are looked for on, along the longest side. */
const GRID = 48;

/** Up to `count` good places: the deepest inside the face first, then each as far from the others as it can be. */
export function goodPlaces(face: Face, look: ConnectorLook, count: number, pinsOnUpper: boolean): Connector[] {
  const { min, max } = face.section;
  const step = Math.max((max[0] - min[0]) / GRID, (max[1] - min[1]) / GRID, 0.2);
  const reach = connectorReach(look);
  const free: { k: Connector; room: number }[] = [];
  for (let y = min[1] + step / 2; y < max[1]; y += step)
    for (let x = min[0] + step / 2; x < max[0]; x += step) {
      if (!insideOf(face.section, x, y)) continue;
      const room = edgeDistance(face.section, x, y);
      // A little more than it needs, so the walls around it are strong.
      if (room >= reach * 1.3 + WALL) free.push({ k: { ...look, x, y }, room });
    }
  const open = free.filter(({ k }) => misfitOf(face, k, [], pinsOnUpper) === null);
  const chosen: Connector[] = [];
  const gap = ({ k, room }: (typeof open)[number]) => (chosen.length === 0 ? room : Math.min(...chosen.map((c) => Math.hypot(c.x - k.x, c.y - k.y))));
  // The first one in the middle would leave the second nowhere good to go: with several, start from a far corner.
  const middle = { x: (min[0] + max[0]) / 2, y: (min[1] + max[1]) / 2 };
  while (chosen.length < count && open.length > 0) {
    const score = (c: (typeof open)[number]) => (chosen.length === 0 && count > 1 ? Math.hypot(c.k.x - middle.x, c.k.y - middle.y) : gap(c));
    const next = open.reduce((a, b) => (score(b) > score(a) ? b : a));
    if (chosen.length > 0 && gap(next) < 2 * reach + WALL) break;
    chosen.push({ ...next.k, x: Math.round(next.k.x * 100) / 100, y: Math.round(next.k.y * 100) / 100 });
  }
  return chosen;
}

/** A dovetail that suits the size of the face. */
export function grooveFor(s: Section): Groove {
  const round = (v: number) => Math.round(v * 2) / 2;
  const width = Math.max(2, round((s.max[0] - s.min[0]) * 0.3));
  const depth = Math.max(1, round(Math.min(width * 0.5, -s.min[2] * 0.4, 15)));
  return { depth, width, flapAngle: 60, grooveAngle: 0, tolerance: 0.1 };
}

/** The dovetail's outline across it at `y`, from one side of the face to the other. Null when it narrows to nothing. */
export function grooveOutline(g: Groove, s: Pick<Section, "min" | "max">, y: number): [number, number][] | null {
  const mouth = g.width / 2 - y * Math.tan((g.grooveAngle / 2) * DEG);
  const floor = mouth + g.depth / Math.tan(g.flapAngle * DEG);
  if (mouth < 0.5 + g.tolerance * 2) return null;
  const side = Math.max(-s.min[0], s.max[0], floor) + 6;
  return [
    [-side, 0],
    [-mouth, 0],
    [-floor, -g.depth],
    [floor, -g.depth],
    [mouth, 0],
    [side, 0],
  ];
}

/** Whether the groove leaves plastic all around it. */
export function grooveFits(g: Groove, s: Section): boolean {
  const ends = [s.min[1] - 1, s.max[1] + 1].map((y) => grooveOutline(g, s, y));
  if (ends.some((e) => e === null) || g.depth >= -s.min[2] - WALL || g.depth - g.tolerance <= 0.2) return false;
  const widest = Math.max(...ends.map((e) => Math.max(e![3]![0], e![4]![0])));
  return -widest - WALL > s.min[0] && widest + WALL < s.max[0];
}
