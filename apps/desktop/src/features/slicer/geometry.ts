import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { MeshReport } from "./types";

/** Where an object sits on the bed and how it is turned and sized. */
export interface Placement {
  /** Center of the object's footprint on the bed, in mm. */
  x: number;
  y: number;
  /** Rotation in degrees around X, Y and Z. */
  rotation: [number, number, number];
  /** Uniform scale, 1 = 100%. */
  scale: number;
  /** Extra scale along the part's own X, Y and Z; a negative value mirrors. Missing = 1, 1, 1. */
  axes?: [number, number, number];
}

/** Size of the placed object, relative to its placement point. */
export interface Footprint {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** How much to raise the object so it rests on the bed. */
  lift: number;
  height: number;
}

const DEG = Math.PI / 180;

/** Rotation and scale around the model's own center, before moving it onto the bed. */
export function orientMatrix(report: MeshReport, placement: Placement): Matrix4 {
  const { min, max } = report.bounds;
  const center = new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
  const [rx, ry, rz] = placement.rotation;
  return new Matrix4()
    .makeRotationFromEuler(new Euler(rx * DEG, ry * DEG, rz * DEG, "XYZ"))
    .multiply(
      new Matrix4().makeScale(
        placement.scale * (placement.axes?.[0] ?? 1),
        placement.scale * (placement.axes?.[1] ?? 1),
        placement.scale * (placement.axes?.[2] ?? 1),
      ),
    )
    .multiply(new Matrix4().makeTranslation(-center.x, -center.y, -center.z));
}

/**
 * Exact footprint from the vertices, so a rotated object rests on its lowest
 * point instead of on its rotated bounding box.
 */
export function footprint(positions: Float32Array, orient: Matrix4): Footprint {
  const e = orient.elements;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    const tx = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    const ty = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    const tz = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
    if (tx < minX) minX = tx;
    if (tx > maxX) maxX = tx;
    if (ty < minY) minY = ty;
    if (ty > maxY) maxY = ty;
    if (tz < minZ) minZ = tz;
    if (tz > maxZ) maxZ = tz;
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 0, minY: 0, maxY: 0, lift: 0, height: 0 };
  return { minX, maxX, minY, maxY, lift: -minZ, height: maxZ - minZ };
}

/** Full model-to-bed matrix, as sent to the slicer. */
export function placementMatrix(orient: Matrix4, placement: Placement, fp: Footprint): Matrix4 {
  return new Matrix4().makeTranslation(placement.x, placement.y, fp.lift).multiply(orient);
}

export type FitProblem = "outsideBed" | "tooTall" | null;

export function checkFit(placement: Placement, fp: Footprint, bed: [number, number], maxHeight: number): FitProblem {
  const tol = 0.5;
  if (placement.x + fp.minX < -tol || placement.y + fp.minY < -tol || placement.x + fp.maxX > bed[0] + tol || placement.y + fp.maxY > bed[1] + tol) {
    return "outsideBed";
  }
  if (fp.height > maxHeight + tol) return "tooTall";
  return null;
}

/**
 * The parts that can be printed: inside the plate and not taller than the
 * printer. A part left off the plate (or poking out) is simply not sliced,
 * so a plate can be used as a shelf for parts waiting their turn.
 */
export function partsOnPlate<T extends { placement: Placement; footprint: Footprint }>(
  parts: T[],
  bed: [number, number],
  maxHeight: number,
): { inside: T[]; outside: T[] } {
  const inside: T[] = [];
  const outside: T[] = [];
  for (const p of parts) (checkFit(p.placement, p.footprint, bed, maxHeight) ? outside : inside).push(p);
  return { inside, outside };
}

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Finds a free spot for a new object: the bed center when it is free,
 * otherwise the first place (scanning from the center outward) that keeps
 * a gap to the other objects. Returns null if no spot fits inside the bed.
 */
export function tryFindFreeSpot(fp: Footprint, taken: Box[], bed: [number, number], gap = 5): { x: number; y: number } | null {
  const overlaps = (x: number, y: number) =>
    taken.some((b) => x + fp.minX < b.maxX + gap && x + fp.maxX > b.minX - gap && y + fp.minY < b.maxY + gap && y + fp.maxY > b.minY - gap);
  const fits = (x: number, y: number) => x + fp.minX >= 0 && y + fp.minY >= 0 && x + fp.maxX <= bed[0] && y + fp.maxY <= bed[1];
  const cx = bed[0] / 2;
  const cy = bed[1] / 2;
  const step = 5;
  const maxRing = Math.ceil(Math.max(bed[0], bed[1]) / step);
  for (let ring = 0; ring <= maxRing; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const x = cx + i * step;
        const y = cy + j * step;
        if (fits(x, y) && !overlaps(x, y)) return { x, y };
      }
    }
  }
  return null;
}

export function findFreeSpot(fp: Footprint, taken: Box[], bed: [number, number], gap = 5): { x: number; y: number } {
  return tryFindFreeSpot(fp, taken, bed, gap) ?? { x: bed[0] / 2, y: bed[1] / 2 };
}

/** Uniform scale factor to fit an object inside `bed` × `maxHeight` with `marginMm` clearance. */
export function scaleToFit(fp: Footprint, bed: [number, number], maxHeight: number, marginMm = 2): number {
  const width = Math.max(fp.maxX - fp.minX, 1e-4);
  const depth = Math.max(fp.maxY - fp.minY, 1e-4);
  const height = Math.max(fp.height, 1e-4);
  const maxW = Math.max(bed[0] - marginMm * 2, 1);
  const maxD = Math.max(bed[1] - marginMm * 2, 1);
  const maxH = Math.max(maxHeight - marginMm, 1);
  const ratio = Math.min(maxW / width, maxD / depth, maxH / height);
  return ratio >= 1 ? 1 : Math.max(0.01, Math.floor(ratio * 1000) / 1000);
}

/** Packs parts across as many plates as needed so none overlap or leave the bed. */
export function arrangeAcrossPlates<T extends { id: number; placement: Placement; footprint: Footprint }>(
  objects: T[],
  bed: [number, number],
  gap = 6,
): { plate: number; id: number; placement: Placement }[] {
  const area = (o: T) => (o.footprint.maxX - o.footprint.minX) * (o.footprint.maxY - o.footprint.minY);
  const platesTaken: Box[][] = [[]];
  return [...objects]
    .sort((a, b) => area(b) - area(a))
    .map((o) => {
      for (let p = 0; p < platesTaken.length; p++) {
        const spot = tryFindFreeSpot(o.footprint, platesTaken[p]!, bed, gap);
        if (spot) {
          platesTaken[p]!.push({
            minX: spot.x + o.footprint.minX,
            maxX: spot.x + o.footprint.maxX,
            minY: spot.y + o.footprint.minY,
            maxY: spot.y + o.footprint.maxY,
          });
          return { plate: p, id: o.id, placement: { ...o.placement, ...spot } };
        }
      }
      const plate = platesTaken.length;
      const spot = { x: bed[0] / 2, y: bed[1] / 2 };
      platesTaken.push([
        {
          minX: spot.x + o.footprint.minX,
          maxX: spot.x + o.footprint.maxX,
          minY: spot.y + o.footprint.minY,
          maxY: spot.y + o.footprint.maxY,
        },
      ]);
      return { plate, id: o.id, placement: { ...o.placement, ...spot } };
    });
}

/**
 * Spots for as many more copies of a footprint as fit around the parts
 * already there: scans the bed in 1 mm steps from the front-left corner and
 * keeps every spot that fits, so copies pack in tight rows.
 */
export function packSpots(fp: Footprint, taken: Box[], bed: [number, number], gap = 5, max = 200): { x: number; y: number }[] {
  const boxes = [...taken];
  const out: { x: number; y: number }[] = [];
  const free = (x: number, y: number) =>
    !boxes.some((b) => x + fp.minX < b.maxX + gap && x + fp.maxX > b.minX - gap && y + fp.minY < b.maxY + gap && y + fp.maxY > b.minY - gap);
  for (let y = -fp.minY; y + fp.maxY <= bed[1] && out.length < max; y += 1) {
    for (let x = -fp.minX; x + fp.maxX <= bed[0] && out.length < max; x += 1) {
      if (!free(x, y)) continue;
      out.push({ x, y });
      boxes.push({ minX: x + fp.minX, maxX: x + fp.maxX, minY: y + fp.minY, maxY: y + fp.maxY });
    }
  }
  return out;
}

/** The biggest scale that keeps the part on the bed (with `margin` mm around) and under the height limit. */
export function fitScale(placement: Placement, fp: Footprint, bed: [number, number], maxHeight: number, margin = 5): number {
  const w = fp.maxX - fp.minX;
  const d = fp.maxY - fp.minY;
  if (!(w > 0) || !(d > 0) || !(fp.height > 0)) return placement.scale;
  const k = Math.min((bed[0] - 2 * margin) / w, (bed[1] - 2 * margin) / d, maxHeight / fp.height);
  // A hair under, so rounding never pushes it over the edge.
  return placement.scale * k * 0.999;
}

/**
 * New rotation that turns the clicked face (normal in the model's own
 * coordinates) to face straight down, so the part lies flat on it.
 */
export function layOnFace(rotation: Placement["rotation"], localNormal: Vector3): Placement["rotation"] {
  const current = new Quaternion().setFromEuler(new Euler(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG, "XYZ"));
  const world = localNormal.clone().normalize().applyQuaternion(current);
  const turn = new Quaternion().setFromUnitVectors(world, new Vector3(0, 0, -1));
  const e = new Euler().setFromQuaternion(turn.multiply(current), "XYZ");
  const deg = (r: number) => {
    const d = Math.round((r / DEG) * 100) / 100;
    return Object.is(d, -0) ? 0 : d;
  };
  return [deg(e.x), deg(e.y), deg(e.z)];
}

/**
 * Picks the part's own direction that should face the bed: the flat side with
 * the most area (summed over triangles that share a normal), like the simple
 * "auto orient" of other slicers. Returns null for an empty mesh.
 */
export function bestBaseNormal(positions: Float32Array, indices: Uint32Array): Vector3 | null {
  const groups = new Map<string, { area: number; n: Vector3 }>();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let i = 0; i + 2 < indices.length; i += 3) {
    a.fromArray(positions, indices[i]! * 3);
    b.fromArray(positions, indices[i + 1]! * 3);
    c.fromArray(positions, indices[i + 2]! * 3);
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    const area = n.length() / 2;
    if (area < 1e-9) continue;
    n.normalize();
    // Normals within about 1° land in the same group.
    const key = `${Math.round(n.x * 60)},${Math.round(n.y * 60)},${Math.round(n.z * 60)}`;
    const g = groups.get(key);
    if (g) {
      g.area += area;
      g.n.addScaledVector(n, area);
    } else {
      groups.set(key, { area, n: n.clone().multiplyScalar(area) });
    }
  }
  let best: { area: number; n: Vector3 } | null = null;
  for (const g of groups.values()) if (!best || g.area > best.area) best = g;
  return best ? best.n.normalize() : null;
}

/**
 * Packs every part on the bed again, biggest first, from the center outward.
 * Like the "Arrange" button (A) of other slicers, without rotating parts.
 */
export function arrange<T extends { id: number; placement: Placement; footprint: Footprint }>(
  objects: T[],
  bed: [number, number],
  gap = 6,
): { id: number; placement: Placement }[] {
  const area = (o: T) => (o.footprint.maxX - o.footprint.minX) * (o.footprint.maxY - o.footprint.minY);
  const taken: Box[] = [];
  return [...objects]
    .sort((a, b) => area(b) - area(a))
    .map((o) => {
      const spot = findFreeSpot(o.footprint, taken, bed, gap);
      taken.push({
        minX: spot.x + o.footprint.minX,
        maxX: spot.x + o.footprint.maxX,
        minY: spot.y + o.footprint.minY,
        maxY: spot.y + o.footprint.maxY,
      });
      return { id: o.id, placement: { ...o.placement, ...spot } };
    });
}

/** Model-to-bed matrix of a volume attached to a part: it sits at the part's center plus its offset. */
export function volumeMatrix(
  parent: { placement: Placement; footprint: Footprint },
  volume: { report: MeshReport; offset: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] },
): Matrix4 {
  const { min, max } = volume.report.bounds;
  const [rx, ry, rz] = volume.rotation;
  const [ox, oy, oz] = volume.offset;
  return new Matrix4()
    .makeTranslation(parent.placement.x + ox, parent.placement.y + oy, parent.footprint.lift + oz)
    .multiply(new Matrix4().makeRotationFromEuler(new Euler(rx * DEG, ry * DEG, rz * DEG, "XYZ")))
    .multiply(new Matrix4().makeScale(...volume.scale))
    .multiply(new Matrix4().makeTranslation(-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2));
}
