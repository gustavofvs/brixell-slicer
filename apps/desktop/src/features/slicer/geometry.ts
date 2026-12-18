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
    .multiply(new Matrix4().makeScale(placement.scale * (placement.axes?.[0] ?? 1), placement.scale * (placement.axes?.[1] ?? 1), placement.scale * (placement.axes?.[2] ?? 1)))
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
  if (
    placement.x + fp.minX < -tol ||
    placement.y + fp.minY < -tol ||
    placement.x + fp.maxX > bed[0] + tol ||
    placement.y + fp.maxY > bed[1] + tol
  ) {
    return "outsideBed";
  }
  if (fp.height > maxHeight + tol) return "tooTall";
  return null;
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
 * a gap to the other objects.
 */
export function findFreeSpot(fp: Footprint, taken: Box[], bed: [number, number], gap = 5): { x: number; y: number } {
  const overlaps = (x: number, y: number) =>
    taken.some(
      (b) =>
        x + fp.minX < b.maxX + gap && x + fp.maxX > b.minX - gap && y + fp.minY < b.maxY + gap && y + fp.maxY > b.minY - gap,
    );
  const fits = (x: number, y: number) =>
    x + fp.minX >= 0 && y + fp.minY >= 0 && x + fp.maxX <= bed[0] && y + fp.maxY <= bed[1];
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
  return { x: cx, y: cy };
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
