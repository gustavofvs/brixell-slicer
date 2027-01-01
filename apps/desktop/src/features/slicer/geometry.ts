import { Mat4, Quat, Vec3, type Vec3Like } from "./math3d";
import { postureOf } from "./posture";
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
export function orientMatrix(report: MeshReport, placement: Placement): Mat4 {
  const { min, max } = report.bounds;
  const cx = (min.x + max.x) / 2;
  const cy = (min.y + max.y) / 2;
  const cz = (min.z + max.z) / 2;
  const [rx, ry, rz] = placement.rotation;
  return Mat4.rotationEulerXYZ(rx * DEG, ry * DEG, rz * DEG)
    .multiply(
      Mat4.scale(
        placement.scale * (placement.axes?.[0] ?? 1),
        placement.scale * (placement.axes?.[1] ?? 1),
        placement.scale * (placement.axes?.[2] ?? 1),
      ),
    )
    .multiply(Mat4.translation(-cx, -cy, -cz));
}

/**
 * Exact footprint from the vertices, so a rotated object rests on its lowest
 * point instead of on its rotated bounding box.
 */
export function footprint(positions: Float32Array, orient: Mat4): Footprint {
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

/** Exact O(1) footprint rotated +90° around Z (no vertex scan required). */
export function rotateFootprint90(fp: Footprint): Footprint {
  return {
    minX: -fp.maxY,
    maxX: -fp.minY,
    minY: fp.minX,
    maxY: fp.maxX,
    lift: fp.lift,
    height: fp.height,
  };
}

/** Full model-to-bed matrix, as sent to the slicer. */
export function placementMatrix(orient: Mat4, placement: Placement, fp: Footprint): Mat4 {
  return Mat4.translation(placement.x, placement.y, fp.lift).multiply(orient);
}

/** A rectangle on the bed, in mm. */
export interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** The space a part takes on the plate. */
export const boxOf = ({ placement: p, footprint: f }: { placement: Placement; footprint: Footprint }): Box => ({
  minX: p.x + f.minX,
  maxX: p.x + f.maxX,
  minY: p.y + f.minY,
  maxY: p.y + f.maxY,
});

/** Width, depth and the boxes inside them where the printer cannot print. */
export type BedArea = [width: number, depth: number, blocked?: Box[]];

/** The bed of a printer, with the places it cannot reach. */
export function bedOf(machine: { bedSize: [number, number]; blocked?: [number, number, number, number][] }): BedArea {
  const [w, d] = machine.bedSize;
  if (!machine.blocked?.length) return [w, d];
  return [w, d, machine.blocked.map(([minX, minY, maxX, maxY]) => ({ minX, minY, maxX, maxY }))];
}

/** Whether a part stays off the places the printer cannot reach; `slack` mm over the line is fine. */
function clearOfBlocked(x: number, y: number, fp: Footprint, bed: BedArea, slack = 0): boolean {
  return !bed[2] || !boxOverlaps(x, y, fp, bed[2], -slack);
}

/** The biggest scale up to `k` that keeps a part at the bed's center off the places the printer cannot reach. */
function scaleOffBlocked(w: number, d: number, k: number, bed: BedArea): number {
  const fits = (s: number) =>
    clearOfBlocked(bed[0] / 2, bed[1] / 2, { minX: (-w * s) / 2, maxX: (w * s) / 2, minY: (-d * s) / 2, maxY: (d * s) / 2, lift: 0, height: 0 }, bed);
  if (fits(k)) return k;
  let lo = 0;
  let hi = k;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export type FitProblem = "outsideBed" | "tooTall" | null;

export function checkFit(placement: Placement, fp: Footprint, bed: BedArea, maxHeight: number): FitProblem {
  const tol = 0.5;
  if (placement.x + fp.minX < -tol || placement.y + fp.minY < -tol || placement.x + fp.maxX > bed[0] + tol || placement.y + fp.maxY > bed[1] + tol) {
    return "outsideBed";
  }
  if (!clearOfBlocked(placement.x, placement.y, fp, bed, tol)) return "outsideBed";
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
  bed: BedArea,
  maxHeight: number,
): { inside: T[]; outside: T[] } {
  const inside: T[] = [];
  const outside: T[] = [];
  for (const p of parts) (checkFit(p.placement, p.footprint, bed, maxHeight) ? outside : inside).push(p);
  return { inside, outside };
}

export interface MeshPrintability {
  totalAreaMm2: number;
  bedContactMm2: number;
  overhangAreaMm2: number;
  overhangVolumeMm3: number;
  overhangRatio: number;
  stabilityRatio: number;
  needsSupports: boolean;
  lowAdhesion: boolean;
  heightMm: number;
}

export interface OrientationContext {
  scale?: [number, number, number];
  /** Painted triangles (triangleIndex, 1-based filament slot). */
  paintedColors?: readonly [number, number][];
  /** Base filament slot of the object (1-based). */
  baseFilament?: number;
  /** True when the plate uses more than one filament slot. */
  isMulticolorPlate?: boolean;
  /** Active layer height in mm (default 0.2). */
  layerHeightMm?: number;
  /** Estimated net purge grams per ACE tool change. */
  purgeGramsPerSwap?: number;
  /** The part will be pulled or bent: its layers should not lie across the thin places. */
  strong?: boolean;
}

export interface ColorBandEstimate {
  layerCount: number;
  layerMasks: Uint32Array;
  multicolorLayers: number;
  estimatedSwaps: number;
}

export interface PackedSpot {
  x: number;
  y: number;
  deltaRz: 0 | 90;
}

export interface MaxCopyPackResult {
  original?: PackedSpot;
  copies: PackedSpot[];
}

export function boxOverlaps(x: number, y: number, fp: Footprint, taken: Box[], gap: number): boolean {
  const minX = x + fp.minX;
  const maxX = x + fp.maxX;
  const minY = y + fp.minY;
  const maxY = y + fp.maxY;
  const eps = 1e-4;
  return taken.some((b) => minX < b.maxX + gap - eps && maxX > b.minX - gap + eps && minY < b.maxY + gap - eps && maxY > b.minY - gap + eps);
}

function boxFitsBed(x: number, y: number, fp: Footprint, bed: BedArea, margin = 0): boolean {
  return x + fp.minX >= margin && y + fp.minY >= margin && x + fp.maxX <= bed[0] - margin && y + fp.maxY <= bed[1] - margin && clearOfBlocked(x, y, fp, bed);
}

/**
 * Finds a free spot for a new object: the bed center when it is free,
 * otherwise the first place (scanning from the center outward) that keeps
 * a gap to the other objects, with an edge-candidate fallback for tight plates.
 * Returns null if no spot fits inside the bed.
 */
export function tryFindFreeSpot(fp: Footprint, taken: Box[], bed: BedArea, gap = 5): { x: number; y: number } | null {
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
        if (boxFitsBed(x, y, fp, bed) && !boxOverlaps(x, y, fp, taken, gap)) return { x, y };
      }
    }
  }

  // Exact edge-candidate fallback (places tightly next to existing boxes and bed edges).
  const margin = 1;
  const xs = new Set<number>([margin - fp.minX, bed[0] - margin - fp.maxX]);
  const ys = new Set<number>([margin - fp.minY, bed[1] - margin - fp.maxY]);
  for (const b of taken) {
    xs.add(b.maxX + gap - fp.minX);
    xs.add(b.minX - gap - fp.maxX);
    xs.add(b.minX - fp.minX);
    ys.add(b.maxY + gap - fp.minY);
    ys.add(b.minY - gap - fp.maxY);
    ys.add(b.minY - fp.minY);
  }
  for (const b of bed[2] ?? []) {
    xs.add(b.maxX - fp.minX).add(b.minX - fp.maxX);
    ys.add(b.maxY - fp.minY).add(b.minY - fp.maxY);
  }
  let bestSpot: { x: number; y: number } | null = null;
  let bestDist = Infinity;
  for (const x of xs) {
    for (const y of ys) {
      if (!boxFitsBed(x, y, fp, bed) || boxOverlaps(x, y, fp, taken, gap)) continue;
      const dist = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestSpot = { x, y };
      }
    }
  }
  if (bestSpot) return bestSpot;

  // Fine 2mm scan as a last resort.
  for (let y = -fp.minY; y + fp.maxY <= bed[1]; y += 2) {
    for (let x = -fp.minX; x + fp.maxX <= bed[0]; x += 2) {
      if (!boxOverlaps(x, y, fp, taken, gap) && clearOfBlocked(x, y, fp, bed)) return { x, y };
    }
  }
  return null;
}

/**
 * Stages an object cleanly outside the right edge of the bed without overlapping
 * the bed, any in-bed object, or any other staged overflow object.
 */
export function findOutsideSpot(fp: Footprint, taken: Box[], bed: BedArea, gap = 6): { x: number; y: number } {
  const startX = bed[0] + 16;
  const w = Math.max(1, fp.maxX - fp.minX);
  const stepX = w + gap;
  for (let col = 0; col < 50; col++) {
    const x = startX + col * stepX - fp.minX;
    for (let y = -fp.minY; y + fp.maxY <= Math.max(bed[1], fp.maxY - fp.minY); y += 4) {
      if (!boxOverlaps(x, y, fp, taken, gap)) return { x, y };
    }
    // Check right after any blocking box's maxY in this column.
    let bestY: number | null = null;
    for (const b of taken) {
      const y = b.maxY + gap - fp.minY;
      if (y < -fp.minY - 1e-4) continue;
      if (boxOverlaps(x, y, fp, taken, gap)) continue;
      if (bestY === null || y < bestY) bestY = y;
    }
    if (bestY !== null) return { x, y: bestY };
  }
  const maxTakenX = taken.reduce((m, b) => Math.max(m, b.maxX), startX);
  return { x: maxTakenX + gap - fp.minX, y: -fp.minY };
}

export function findFreeSpot(fp: Footprint, taken: Box[], bed: BedArea, gap = 5): { x: number; y: number } {
  return tryFindFreeSpot(fp, taken, bed, gap) ?? findOutsideSpot(fp, taken, bed, gap);
}

/** Uniform scale factor to fit an object inside `bed` × `maxHeight` with `marginMm` clearance. */
export function scaleToFit(fp: Footprint, bed: BedArea, maxHeight: number, marginMm = 2): number {
  const width = Math.max(fp.maxX - fp.minX, 1e-4);
  const depth = Math.max(fp.maxY - fp.minY, 1e-4);
  const height = Math.max(fp.height, 1e-4);
  const maxW = Math.max(bed[0] - marginMm * 2, 1);
  const maxD = Math.max(bed[1] - marginMm * 2, 1);
  const maxH = Math.max(maxHeight - marginMm, 1);
  const ratio = scaleOffBlocked(width, depth, Math.min(maxW / width, maxD / depth, maxH / height, 1), bed);
  return ratio >= 1 ? 1 : Math.max(0.01, Math.floor(ratio * 1000) / 1000);
}

/** Packs parts across as many plates as needed so none overlap or leave the bed. */
export function arrangeAcrossPlates<T extends { id: number; placement: Placement; footprint: Footprint }>(
  objects: T[],
  bed: BedArea,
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
export function packSpots(fp: Footprint, taken: Box[], bed: BedArea, gap = 5, max = 200): { x: number; y: number }[] {
  const boxes = [...taken];
  const out: { x: number; y: number }[] = [];
  const free = (x: number, y: number) =>
    !boxes.some((b) => x + fp.minX < b.maxX + gap && x + fp.maxX > b.minX - gap && y + fp.minY < b.maxY + gap && y + fp.maxY > b.minY - gap);
  for (let y = -fp.minY; y + fp.maxY <= bed[1] && out.length < max; y += 1) {
    for (let x = -fp.minX; x + fp.maxX <= bed[0] && out.length < max; x += 1) {
      if (!free(x, y) || !clearOfBlocked(x, y, fp, bed)) continue;
      out.push({ x, y });
      boxes.push({ minX: x + fp.minX, maxX: x + fp.maxX, minY: y + fp.minY, maxY: y + fp.maxY });
    }
  }
  return out;
}

/** The biggest scale that keeps the part on the bed (with `margin` mm around) and under the height limit. */
export function fitScale(placement: Placement, fp: Footprint, bed: BedArea, maxHeight: number, margin = 5): number {
  const w = fp.maxX - fp.minX;
  const d = fp.maxY - fp.minY;
  if (!(w > 0) || !(d > 0) || !(fp.height > 0)) return placement.scale;
  const k = scaleOffBlocked(w, d, Math.min((bed[0] - 2 * margin) / w, (bed[1] - 2 * margin) / d, maxHeight / fp.height), bed);
  // A hair under, so rounding never pushes it over the edge.
  return placement.scale * k * 0.999;
}

/** A face's normal once the part is stretched or mirrored along its axes. */
export function stretchedNormal(n: Vec3Like, axes: Placement["axes"]): Vec3Like {
  const [x, y, z] = axes ?? [1, 1, 1];
  return { x: n.x / x, y: n.y / y, z: n.z / z };
}

/**
 * New rotation that turns the clicked face (its normal before the turn) to face straight down, so the part lies flat on it.
 */
export function layOnFace(rotation: Placement["rotation"], localNormal: Vec3Like): Placement["rotation"] {
  const current = Quat.fromEulerXYZ(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG);
  const world = new Vec3(localNormal.x, localNormal.y, localNormal.z).normalize().applyQuat(current);
  const turn = Quat.betweenUnits(world, { x: 0, y: 0, z: -1 });
  return toDegrees(current.multiplyLeft(turn));
}

function toDegrees(q: Quat): Placement["rotation"] {
  return q.toEulerXYZ().map((r) => Math.round((r / DEG) * 100) / 100 + 0) as Placement["rotation"];
}

/**
 * New rotation after turning the part around an axis of the plate (0 X, 1 Y, 2 Z). Adding to one of the
 * three angles instead would tip over a part that is already turned: around Z it must only spin on the bed.
 */
export function turnOnPlate(rotation: Placement["rotation"], axis: number, degrees: number): Placement["rotation"] {
  const turn = [0, 0, 0] as Placement["rotation"];
  turn[axis] = degrees * DEG;
  return toDegrees(Quat.fromEulerXYZ(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG).multiplyLeft(Quat.fromEulerXYZ(...turn)));
}

/**
 * The angles the panel shows: turns around the plate's own X, then Y, then Z, so that changing
 * Z only spins the part, also when it lies on its side.
 */
export function plateAngles(rotation: Placement["rotation"]): Placement["rotation"] {
  if (rotation.filter((r) => r !== 0).length < 2) return rotation;
  const turn = Quat.fromEulerXYZ(rotation[0] * DEG, rotation[1] * DEG, rotation[2] * DEG).invert();
  const [x, y, z] = toDegrees(turn).map((r) => 0 - r) as Placement["rotation"];
  // Two sets of angles tell the same turn: the smaller one is easier to read.
  const half = (r: number) => (r > 0 ? r - 180 : r + 180);
  const other: Placement["rotation"] = [half(x), y > 0 ? 180 - y : -180 - y, half(z)];
  const sum = (a: Placement["rotation"]) => a.reduce((n, r) => n + Math.abs(r), 0);
  return sum(other) < sum([x, y, z]) - 0.01 ? other : [x, y, z];
}

/** The rotation that `plateAngles` tells as these angles. */
export function fromPlateAngles([x, y, z]: Placement["rotation"]): Placement["rotation"] {
  return toDegrees(Quat.fromEulerXYZ(-x * DEG, -y * DEG, -z * DEG).invert());
}

function centerPackedGroup(spots: PackedSpot[], fp0: Footprint, fp90: Footprint, bed: BedArea): PackedSpot[] {
  if (spots.length === 0) return spots;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of spots) {
    const fp = s.deltaRz === 90 ? fp90 : fp0;
    if (s.x + fp.minX < minX) minX = s.x + fp.minX;
    if (s.x + fp.maxX > maxX) maxX = s.x + fp.maxX;
    if (s.y + fp.minY < minY) minY = s.y + fp.minY;
    if (s.y + fp.maxY > maxY) maxY = s.y + fp.maxY;
  }
  const [dx, dy] = shiftClear(
    spots.map((s) => ({ x: s.x, y: s.y, fp: s.deltaRz === 90 ? fp90 : fp0 })),
    bed[0] / 2 - (minX + maxX) / 2,
    bed[1] / 2 - (minY + maxY) / 2,
    bed,
  );
  return spots.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
}

/** As much of the shift `dx`, `dy` as keeps every part where the printer reaches. */
function shiftClear(parts: { x: number; y: number; fp: Footprint }[], dx: number, dy: number, bed: BedArea): [number, number] {
  const ok = (kx: number, ky: number) => parts.every((p) => clearOfBlocked(p.x + dx * kx, p.y + dy * ky, p.fp, bed));
  for (const k of [1, 0.75, 0.5, 0.25]) {
    if (ok(k, k)) return [dx * k, dy * k];
    if (ok(k, 0)) return [dx * k, 0];
    if (ok(0, k)) return [0, dy * k];
  }
  return [0, 0];
}

function packGridWithRemainder(
  primaryFp: Footprint,
  primaryRz: 0 | 90,
  secondaryFp: Footprint,
  secondaryRz: 0 | 90,
  fixed: Box[],
  bed: BedArea,
  gap: number,
  margin: number,
  maxTotal: number,
): PackedSpot[] {
  const boxes = [...fixed];
  const out: PackedSpot[] = [];

  const pw = primaryFp.maxX - primaryFp.minX;
  const pd = primaryFp.maxY - primaryFp.minY;
  const stepX = Math.max(1, pw + gap);
  const stepY = Math.max(1, pd + gap);

  // 1) Tight row-column grid using exact footprint + gap stride.
  for (let y = margin - primaryFp.minY; y + primaryFp.maxY <= bed[1] - margin + 1e-4 && out.length < maxTotal; y += stepY) {
    for (let x = margin - primaryFp.minX; x + primaryFp.maxX <= bed[0] - margin + 1e-4 && out.length < maxTotal; x += stepX) {
      const blocked = bed[2]?.find((b) => boxOverlaps(x, y, primaryFp, [b], 0));
      if (blocked) {
        // The row goes on right after it.
        x = blocked.maxX - primaryFp.minX - stepX;
        continue;
      }
      if (boxOverlaps(x, y, primaryFp, boxes, gap)) continue;
      out.push({ x, y, deltaRz: primaryRz });
      boxes.push({ minX: x + primaryFp.minX, maxX: x + primaryFp.maxX, minY: y + primaryFp.minY, maxY: y + primaryFp.maxY });
    }
  }

  // 2) Fill remaining strips with either secondary (90° rotated) or primary using exact edge candidates.
  const variants: { fp: Footprint; rz: 0 | 90 }[] = [
    { fp: secondaryFp, rz: secondaryRz },
    { fp: primaryFp, rz: primaryRz },
  ];
  let progress = true;
  while (progress && out.length < maxTotal) {
    progress = false;
    let best: { x: number; y: number; fp: Footprint; rz: 0 | 90; score: number } | null = null;
    for (const v of variants) {
      const xs = new Set<number>([margin - v.fp.minX]);
      const ys = new Set<number>([margin - v.fp.minY]);
      for (const b of boxes) {
        xs.add(b.maxX + gap - v.fp.minX);
        ys.add(b.maxY + gap - v.fp.minY);
        if (b.minX >= margin && b.minX - v.fp.minX + v.fp.maxX <= bed[0] - margin + 1e-4) xs.add(b.minX - v.fp.minX);
        if (b.minY >= margin && b.minY - v.fp.minY + v.fp.maxY <= bed[1] - margin + 1e-4) ys.add(b.minY - v.fp.minY);
      }
      for (const b of bed[2] ?? []) {
        xs.add(b.maxX - v.fp.minX);
        ys.add(b.maxY - v.fp.minY);
      }
      for (const y of ys) {
        if (y + v.fp.minY < margin - 1e-4 || y + v.fp.maxY > bed[1] - margin + 1e-4) continue;
        for (const x of xs) {
          if (x + v.fp.minX < margin - 1e-4 || x + v.fp.maxX > bed[0] - margin + 1e-4) continue;
          if (boxOverlaps(x, y, v.fp, boxes, gap) || !clearOfBlocked(x, y, v.fp, bed)) continue;
          const score = y * 10000 + x;
          if (!best || score < best.score) best = { x, y, fp: v.fp, rz: v.rz, score };
        }
      }
    }
    if (best) {
      out.push({ x: best.x, y: best.y, deltaRz: best.rz });
      boxes.push({
        minX: best.x + best.fp.minX,
        maxX: best.x + best.fp.maxX,
        minY: best.y + best.fp.minY,
        maxY: best.y + best.fp.maxY,
      });
      progress = true;
    }
  }

  return out;
}

/**
 * Packs the maximum number of copies (0° or 90° Z-rotation ONLY, so print
 * orientation and supports stay untouched). When repacking the original piece
 * fits strictly more copies than leaving it fixed, returns `original` with its
 * new spot and rotation so the entire plate packs cleanly and stays centered.
 */
export function packMaxCopies(
  fp0: Footprint,
  fp90: Footprint,
  otherTaken: Box[],
  bed: BedArea,
  gap = 4,
  maxCopies = 200,
): MaxCopyPackResult {
  const margin = Math.min(2, Math.max(0, Math.min(bed[0], bed[1]) * 0.02));
  const maxTotal = maxCopies + 1;

  const s0 = packGridWithRemainder(fp0, 0, fp90, 90, otherTaken, bed, gap, margin, maxTotal);
  const s90 = packGridWithRemainder(fp90, 90, fp0, 0, otherTaken, bed, gap, margin, maxTotal);

  let best = s90.length > s0.length ? s90 : s0;

  if (best.length <= 1) {
    // Try zero margin in case the part barely fits the bed.
    const t0 = packGridWithRemainder(fp0, 0, fp90, 90, otherTaken, bed, gap, 0, maxTotal);
    const t90 = packGridWithRemainder(fp90, 90, fp0, 0, otherTaken, bed, gap, 0, maxTotal);
    if (t0.length > best.length) best = t0;
    if (t90.length > best.length) best = t90;
  }

  if (best.length <= 1) {
    return { copies: [] };
  }

  const finalSpots = otherTaken.length === 0 ? centerPackedGroup(best, fp0, fp90, bed) : best;
  const [original, ...copies] = finalSpots;
  return { original, copies: copies.slice(0, maxCopies) };
}

/** Counts tool changes across layer slot bitmasks using the same greedy rule as `colors.rs`. */
export function countGreedyToolSwaps(layerMasks: Uint32Array): { multicolorLayers: number; estimatedSwaps: number } {
  let loaded = -1;
  let multicolorLayers = 0;
  let estimatedSwaps = 0;

  for (let i = 0; i < layerMasks.length; i++) {
    const mask = layerMasks[i]!;
    if (mask === 0) continue;

    // Collect slots present in this layer.
    const slots: number[] = [];
    for (let s = 0; s < 31; s++) {
      if ((mask & (1 << s)) !== 0) slots.push(s);
    }
    if (slots.length > 1) multicolorLayers += 1;

    // Keep the currently loaded slot first if present on this layer.
    if (loaded >= 0) {
      const idx = slots.indexOf(loaded);
      if (idx > 0) {
        slots.splice(idx, 1);
        slots.unshift(loaded);
      }
    }
    for (const s of slots) {
      if (loaded >= 0 && loaded !== s) {
        estimatedSwaps += 1;
      }
      loaded = s;
    }
  }
  return { multicolorLayers, estimatedSwaps };
}

/**
 * Estimates per-layer filament slot occupancy and ACE swaps for a single part
 * oriented with `downLocal` pointing straight down (-Z).
 */
export function estimatePaintedColorBands(
  positions: Float32Array,
  indices: Uint32Array,
  downLocal: Vec3Like,
  scaleVec: [number, number, number] = [1, 1, 1],
  baseFilament = 1,
  paintedColors: readonly [number, number][] = [],
  layerHeightMm = 0.2,
): ColorBandEstimate {
  const triCount = Math.floor(indices.length / 3);
  if (triCount === 0 || positions.length < 9) {
    return { layerCount: 0, layerMasks: new Uint32Array(0), multicolorLayers: 0, estimatedSwaps: 0 };
  }

  const dx = downLocal.x;
  const dy = downLocal.y;
  const dz = downLocal.z;
  const [sx, sy, sz] = scaleVec;
  const vertCount = Math.floor(positions.length / 3);
  const vStep = vertCount > 6000 ? Math.ceil(vertCount / 6000) * 3 : 3;

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < positions.length; i += vStep) {
    const h = -(positions[i]! * sx * dx + positions[i + 1]! * sy * dy + positions[i + 2]! * sz * dz);
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  const heightMm = Math.max(0, maxH - minH);
  const rawLayers = Math.max(1, Math.ceil(heightMm / Math.max(layerHeightMm, 0.05)));
  const maxLayers = 2000;
  const stepZ = rawLayers > maxLayers ? heightMm / maxLayers : Math.max(layerHeightMm, 0.05);
  const layerCount = Math.min(rawLayers, maxLayers);
  const layerMasks = new Uint32Array(layerCount);

  const slotBit = (slot: number) => 1 << Math.max(0, Math.min(30, Math.round(slot) - 1));
  const markTri = (t: number, bit: number) => {
    const base = t * 3;
    if (base + 2 >= indices.length) return;
    const i0 = indices[base]! * 3;
    const i1 = indices[base + 1]! * 3;
    const i2 = indices[base + 2]! * 3;
    const ha = -(positions[i0]! * sx * dx + positions[i0 + 1]! * sy * dy + positions[i0 + 2]! * sz * dz);
    const hb = -(positions[i1]! * sx * dx + positions[i1 + 1]! * sy * dy + positions[i1 + 2]! * sz * dz);
    const hc = -(positions[i2]! * sx * dx + positions[i2 + 1]! * sy * dy + positions[i2 + 2]! * sz * dz);
    const lo = Math.max(0, Math.min(layerCount - 1, Math.floor((Math.min(ha, hb, hc) - minH) / stepZ)));
    const hi = Math.max(lo, Math.min(layerCount - 1, Math.floor((Math.max(ha, hb, hc) - minH) / stepZ)));
    for (let l = lo; l <= hi; l++) {
      layerMasks[l] = layerMasks[l]! | bit;
    }
  };

  // Paint map for exact per-triangle color lookup.
  const paintedMap = paintedColors.length > 0 ? new Map<number, number>(paintedColors) : null;
  const baseBit = slotBit(baseFilament);
  const triStep = triCount > 4000 ? Math.ceil(triCount / 4000) : 1;

  for (let t = 0; t < triCount; t += triStep) {
    const slot = paintedMap?.get(t);
    markTri(t, slot !== undefined ? slotBit(slot) : baseBit);
  }
  // Always include every painted triangle even on dense meshes where triStep > 1.
  if (paintedMap) {
    for (const [t, slot] of paintedMap) {
      markTri(t, slotBit(slot));
    }
  }

  const { multicolorLayers, estimatedSwaps } = countGreedyToolSwaps(layerMasks);
  return { layerCount, layerMasks, multicolorLayers, estimatedSwaps };
}

/**
 * Evaluates overhang area, overhang volume, real bed contact, and stability of a
 * mesh when the model's local direction `downLocal` (unit vector) points straight down (-Z).
 */
function evaluateOrientation(
  positions: Float32Array,
  indices: Uint32Array,
  downLocal: Vec3Like,
  scaleVec: [number, number, number] = [1, 1, 1],
  overhangDeg = 45,
): { stats: MeshPrintability; steepOverhangMm2: number } {
  const empty: MeshPrintability = {
    totalAreaMm2: 0,
    bedContactMm2: 0,
    overhangAreaMm2: 0,
    overhangVolumeMm3: 0,
    overhangRatio: 0,
    stabilityRatio: 0,
    needsSupports: false,
    lowAdhesion: false,
    heightMm: 0,
  };
  const triCount = Math.floor(indices.length / 3);
  if (triCount === 0 || positions.length < 9) return { stats: empty, steepOverhangMm2: 0 };

  const dx = downLocal.x;
  const dy = downLocal.y;
  const dz = downLocal.z;
  const sx = scaleVec[0];
  const sy = scaleVec[1];
  const sz = scaleVec[2];
  const mirrorFlip = sx * sy * sz < 0 ? -1 : 1;

  // Height along world up = -downLocal (strided on dense meshes for instant feedback).
  const vertCount = Math.floor(positions.length / 3);
  const vStep = vertCount > 6000 ? Math.ceil(vertCount / 6000) * 3 : 3;
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < positions.length; i += vStep) {
    const h = -(positions[i]! * sx * dx + positions[i + 1]! * sy * dy + positions[i + 2]! * sz * dz);
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  const heightMm = Math.max(0, maxH - minH);
  const bedTol = 0.6;
  // The angle is the slope from the plate, as in OrcaSlicer: below it, a face hangs.
  const overhangThreshold = Math.cos(overhangDeg * DEG);
  const step = triCount > 4000 ? Math.ceil(triCount / 4000) : 1;

  let totalArea = 0;
  let bedContact = 0;
  let overhangArea = 0;
  let overhangVolume = 0;
  let steepOverhang = 0;

  for (let t = 0; t < triCount; t += step) {
    const base = t * 3;
    const i0 = indices[base]! * 3;
    const i1 = indices[base + 1]! * 3;
    const i2 = indices[base + 2]! * 3;

    const ax = positions[i0]! * sx;
    const ay = positions[i0 + 1]! * sy;
    const az = positions[i0 + 2]! * sz;
    const bx = positions[i1]! * sx;
    const by = positions[i1 + 1]! * sy;
    const bz = positions[i1 + 2]! * sz;
    const cx = positions[i2]! * sx;
    const cy = positions[i2 + 1]! * sy;
    const cz = positions[i2 + 2]! * sz;

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;

    const nx = (aby * acz - abz * acy) * mirrorFlip;
    const ny = (abz * acx - abx * acz) * mirrorFlip;
    const nz = (abx * acy - aby * acx) * mirrorFlip;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) continue;

    const area = (len * 0.5) * step;
    totalArea += area;

    const downDot = (nx * dx + ny * dy + nz * dz) / len;
    if (downDot <= overhangThreshold) continue;

    const ha = -(ax * dx + ay * dy + az * dz);
    const hb = -(bx * dx + by * dy + bz * dz);
    const hc = -(cx * dx + cy * dy + cz * dz);
    const avgH = (ha + hb + hc) / 3;

    if (avgH <= minH + bedTol && downDot > 0.94) {
      bedContact += area;
    } else if (avgH > minH + bedTol) {
      overhangArea += area;
      overhangVolume += area * Math.max(0, avgH - minH);
      if (downDot > 0.85) steepOverhang += area;
    }
  }

  const overhangRatio = totalArea > 0 ? overhangArea / totalArea : 0;
  const stabilityRatio = heightMm / Math.sqrt(Math.max(bedContact, 1));
  // Engraved lines and small ledges add up on a large part without needing support.
  const needsSupports = overhangArea > Math.max(18, totalArea * 0.005) || overhangRatio > 0.035;
  const lowAdhesion = heightMm > 12 && bedContact < Math.max(25, totalArea * 0.035);

  return {
    stats: {
      totalAreaMm2: totalArea,
      bedContactMm2: bedContact,
      overhangAreaMm2: overhangArea,
      overhangVolumeMm3: overhangVolume,
      overhangRatio,
      stabilityRatio,
      needsSupports,
      lowAdhesion,
      heightMm,
    },
    steepOverhangMm2: steepOverhang,
  };
}

function scoreOrientationMetrics(
  stats: MeshPrintability,
  steepOverhangMm2: number,
  paintedSwaps: number,
  ctx?: OrientationContext,
): number {
  const total = Math.max(stats.totalAreaMm2, 1e-4);
  const overhangPct = stats.overhangAreaMm2 / total;
  const steepPct = steepOverhangMm2 / total;
  const contactPct = stats.bedContactMm2 / total;
  const instabilityPenalty = stats.lowAdhesion ? 0.35 : 0;
  const stabilityPenalty = Math.max(0, stats.stabilityRatio - 2.0) * 0.04;
  const heightNorm = stats.heightMm / (Math.sqrt(total) + 1);
  const overhangVolTerm = (stats.overhangVolumeMm3 / Math.max(total * Math.max(stats.heightMm, 1), 1)) * 1.5;

  const layerH = Math.max(ctx?.layerHeightMm ?? 0.2, 0.05);
  const paintedTerm = paintedSwaps * 0.08;
  const multicolorHeightTerm = ctx?.isMulticolorPlate ? (stats.heightMm / layerH) * 0.015 : 0;

  return (
    overhangPct * 5.0 +
    steepPct * 3.5 +
    overhangVolTerm -
    contactPct * 2.2 +
    instabilityPenalty +
    stabilityPenalty +
    heightNorm * 0.08 +
    paintedTerm +
    multicolorHeightTerm
  );
}

/** What strings between separate pieces weigh, for a part apart over its whole height. */
const APART_WEIGHT = 0.25;
/** Each doubling of how easily the layers part, over a solid block. */
const WEAK_WEIGHT = 0.07;
const WEAK_BLOCK = 6;
const MOST_WEAK = 0.45;
/** Directions close enough to the best for the above to change the choice, and how many of them to cut. */
const POSTURE_REACH = APART_WEIGHT + MOST_WEAK;
const POSTURE_TRIES = 8;

function posturePenalty(positions: Float32Array, indices: Uint32Array, downLocal: Vec3Like, ctx?: OrientationContext): number {
  const posture = postureOf(positions, indices, downLocal, ctx?.scale);
  if (!posture) return 0;
  const weak = ctx?.strong ? Math.min(MOST_WEAK, Math.max(0, Math.log2(posture.weak / WEAK_BLOCK)) * WEAK_WEIGHT) : 0;
  return posture.apart * APART_WEIGHT + weak;
}

/** Local direction currently pointing straight down (-Z) for a given placement rotation. */
export function downLocalOf(rotation: Placement["rotation"]): Vec3 {
  const [rx, ry, rz] = rotation;
  const q = Quat.fromEulerXYZ(rx * DEG, ry * DEG, rz * DEG).invert();
  return new Vec3(0, 0, -1).applyQuat(q).normalize();
}

/** Multi-criteria orientation score (lower is better) for a given `downLocal` direction. */
export function evaluateOrientationScore(
  positions: Float32Array,
  indices: Uint32Array,
  downLocal: Vec3Like,
  overhangDeg = 45,
  ctx?: OrientationContext,
): number {
  const scaleVec: [number, number, number] = ctx?.scale ?? [1, 1, 1];
  const { stats, steepOverhangMm2 } = evaluateOrientation(positions, indices, downLocal, scaleVec, overhangDeg);
  const baseFilament = ctx?.baseFilament ?? 1;
  const hasPaintedExtras = Boolean(ctx?.paintedColors?.some(([, s]) => s !== baseFilament));
  const paintedSwaps = hasPaintedExtras
    ? estimatePaintedColorBands(positions, indices, downLocal, scaleVec, baseFilament, ctx?.paintedColors, ctx?.layerHeightMm).estimatedSwaps
    : 0;
  return scoreOrientationMetrics(stats, steepOverhangMm2, paintedSwaps, ctx) + posturePenalty(positions, indices, downLocal, ctx);
}

/** Analyzes real printability (overhangs, support need, bed adhesion) for a placed mesh. */
export function analyzeMeshPrintability(
  positions: Float32Array,
  indices: Uint32Array,
  placement: Placement,
  overhangDeg = 45,
): MeshPrintability {
  const downLocal = downLocalOf(placement.rotation);
  const sx = placement.scale * (placement.axes?.[0] ?? 1);
  const sy = placement.scale * (placement.axes?.[1] ?? 1);
  const sz = placement.scale * (placement.axes?.[2] ?? 1);
  return evaluateOrientation(positions, indices, downLocal, [sx, sy, sz], overhangDeg).stats;
}

/**
 * Picks the part's optimal direction to face the bed: evaluates the 6 canonical
 * axes plus the largest flat-normal clusters, minimizing overhang/support volume
 * and ACE color changes while rewarding strong bed contact and stability.
 * Returns null for an empty mesh.
 */
export function bestBaseNormal(
  positions: Float32Array,
  indices: Uint32Array,
  overhangDeg = 45,
  ctx?: OrientationContext,
): Vec3 | null {
  const triCount = Math.floor(indices.length / 3);
  if (triCount === 0 || positions.length < 9) return null;

  // Normals of the part as it stands: stretched and mirrored.
  const scaleVec: [number, number, number] = ctx?.scale ?? [1, 1, 1];
  const groups = new Map<string, { area: number; nx: number; ny: number; nz: number }>();
  const step = triCount > 4000 ? Math.ceil(triCount / 4000) : 1;

  for (let t = 0; t < triCount; t += step) {
    const base = t * 3;
    const i0 = indices[base]! * 3;
    const i1 = indices[base + 1]! * 3;
    const i2 = indices[base + 2]! * 3;
    const ax = positions[i0]!;
    const ay = positions[i0 + 1]!;
    const az = positions[i0 + 2]!;
    const abx = positions[i1]! - ax;
    const aby = positions[i1 + 1]! - ay;
    const abz = positions[i1 + 2]! - az;
    const acx = positions[i2]! - ax;
    const acy = positions[i2 + 1]! - ay;
    const acz = positions[i2 + 2]! - az;
    const cx = (aby * acz - abz * acy) / scaleVec[0];
    const cy = (abz * acx - abx * acz) / scaleVec[1];
    const cz = (abx * acy - aby * acx) / scaleVec[2];
    const len = Math.hypot(cx, cy, cz);
    const area = (len * 0.5) * step;
    if (area < 1e-9 || len < 1e-12) continue;
    const nx = cx / len;
    const ny = cy / len;
    const nz = cz / len;
    // Bucket normals within ~3° so curved bevels don't flood candidate generation.
    const key = `${Math.round(nx * 20)},${Math.round(ny * 20)},${Math.round(nz * 20)}`;
    const g = groups.get(key);
    if (g) {
      g.area += area;
      g.nx += nx * area;
      g.ny += ny * area;
      g.nz += nz * area;
    } else {
      groups.set(key, { area, nx: nx * area, ny: ny * area, nz: nz * area });
    }
  }

  const candidates: Vec3[] = [
    new Vec3(0, 0, -1),
    new Vec3(0, 0, 1),
    new Vec3(1, 0, 0),
    new Vec3(-1, 0, 0),
    new Vec3(0, 1, 0),
    new Vec3(0, -1, 0),
  ];

  // The twelve 45° edge directions: wedges and brackets often print best on an edge.
  if (triCount <= 300_000) {
    const r = Math.SQRT1_2;
    const edges: [number, number, number][] = [
      [r, r, 0],
      [r, -r, 0],
      [-r, r, 0],
      [-r, -r, 0],
      [r, 0, r],
      [r, 0, -r],
      [-r, 0, r],
      [-r, 0, -r],
      [0, r, r],
      [0, r, -r],
      [0, -r, r],
      [0, -r, -r],
    ];
    for (const [x, y, z] of edges) candidates.push(new Vec3(x, y, z));
  }

  const topClusters = [...groups.values()].sort((x, y) => y.area - x.area).slice(0, 6);
  for (const g of topClusters) {
    const dir = new Vec3(g.nx, g.ny, g.nz).normalize();
    if (!candidates.some((cand) => cand.dot(dir) > 0.995)) {
      candidates.push(dir);
    }
  }

  const baseFilament = ctx?.baseFilament ?? 1;
  const hasPaintedExtras = Boolean(ctx?.paintedColors?.some(([, s]) => s !== baseFilament));
  const scored = candidates.map((dir) => {
    const { stats, steepOverhangMm2 } = evaluateOrientation(positions, indices, dir, scaleVec, overhangDeg);
    const paintedSwaps = hasPaintedExtras
      ? estimatePaintedColorBands(positions, indices, dir, scaleVec, baseFilament, ctx?.paintedColors, ctx?.layerHeightMm).estimatedSwaps
      : 0;
    return { dir, score: scoreOrientationMetrics(stats, steepOverhangMm2, paintedSwaps, ctx) };
  });
  scored.sort((a, b) => a.score - b.score);
  const least = scored[0]!.score;
  let bestDir = scored[0]!.dir;
  let bestScore = Infinity;
  for (const { dir, score: base } of scored.slice(0, POSTURE_TRIES)) {
    if (base > least + POSTURE_REACH) break;
    const score = base + posturePenalty(positions, indices, dir, ctx);
    if (score < bestScore - 1e-9) {
      bestScore = score;
      bestDir = dir;
    }
  }

  return bestDir.clone().normalize();
}

/**
 * Packs every part on the bed again, biggest first, from the center outward.
 * Like the "Arrange" button (A) of other slicers, without rotating parts.
 */
export function arrange<T extends { id: number; placement: Placement; footprint: Footprint }>(
  objects: T[],
  bed: BedArea,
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

/** A part turned on the bed: its footprint and how far it turned (degrees about Z). */
export interface Turn {
  fp: Footprint;
  deltaRz: number;
}

/**
 * The turn about Z that gives a part lying flat its smallest box on the bed, and the same plus 90°:
 * a long part lying across the bed packs far tighter along an edge. Found from the outline of the
 * part seen from above (convex hull), one candidate per hull edge. None when the part already sits square.
 */
export function bestTurns(positions: Float32Array, report: MeshReport, placement: Placement): Turn[] {
  const [rx, ry] = placement.rotation;
  if (Math.abs(rx) > 0.01 || Math.abs(ry) > 0.01) return [];
  const e = orientMatrix(report, placement).elements;
  const count = positions.length / 3;
  const step = Math.max(1, Math.floor(count / 20000));
  const pts: [number, number][] = [];
  for (let i = 0; i < count; i += step) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    pts.push([e[0]! * x + e[4]! * y + e[8]! * z, e[1]! * x + e[5]! * y + e[9]! * z]);
  }
  const hull = convexHull2d(pts);
  if (hull.length < 3) return [];
  const boxArea = (a: number) => {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of hull) {
      const u = x * c - y * s;
      const v = x * s + y * c;
      x0 = Math.min(x0, u);
      x1 = Math.max(x1, u);
      y0 = Math.min(y0, v);
      y1 = Math.max(y1, v);
    }
    return (x1 - x0) * (y1 - y0);
  };
  let best = 0;
  let bestArea = boxArea(0);
  for (let i = 0; i < hull.length; i++) {
    const [ax, ay] = hull[i]!;
    const [bx, by] = hull[(i + 1) % hull.length]!;
    // Turning by minus the edge's angle lays that edge along X.
    const a = -Math.atan2(by - ay, bx - ax);
    const area = boxArea(a);
    if (area < bestArea * 0.995) {
      bestArea = area;
      best = a;
    }
  }
  let deg = (best / DEG) % 90;
  if (deg > 45) deg -= 90;
  if (deg < -45) deg += 90;
  if (Math.abs(deg) < 1) return [];
  deg = Math.round(deg * 10) / 10;
  const turned = (d: number): Turn => {
    const rotation: [number, number, number] = [placement.rotation[0], placement.rotation[1], placement.rotation[2] + d];
    return { fp: footprint(positions, orientMatrix(report, { ...placement, rotation })), deltaRz: d };
  };
  return [turned(deg), turned(deg + 90)];
}

/** Convex hull of points on the plane, counter-clockwise (monotone chain). */
function convexHull2d(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/**
 * Smart arrange using corner-first bottom-left edge-candidate packing with
 * optional 0°/90° Z-rotation per part, plus the turn with the smallest box (`turns`) (keeping print orientation and supports
 * untouched). Centers the packed in-bed group cleanly, and stages any parts
 * that cannot fit cleanly outside the right edge of the bed with zero overlap.
 */
export function arrangeSmart<T extends { id: number; placement: Placement; footprint: Footprint; footprint90?: Footprint; turns?: Turn[] }>(
  objects: T[],
  bed: BedArea,
  gap = 5,
): { id: number; placement: Placement; footprint: Footprint }[] {
  if (objects.length === 0) return [];
  const defaultMargin = 2;
  const dims = (o: T) => {
    const w = o.footprint.maxX - o.footprint.minX;
    const d = o.footprint.maxY - o.footprint.minY;
    return { area: w * d, side: Math.max(w, d) };
  };
  const sorted = [...objects].sort((a, b) => {
    const da = dims(a);
    const db = dims(b);
    return db.area - da.area || db.side - da.side;
  });

  const inBedTaken: Box[] = [];
  const overflowTaken: Box[] = [];
  const inBedPlaced: { id: number; placement: Placement; footprint: Footprint }[] = [];
  const overflowPlaced: { id: number; placement: Placement; footprint: Footprint }[] = [];
  let groupMaxX = 0;
  let groupMaxY = 0;

  const findBestCorner = (
    fp0: Footprint,
    fp90: Footprint,
    margin: number,
    turns: Turn[] = [],
  ): { x: number; y: number; fp: Footprint; deltaRz: number } | null => {
    const variants: Turn[] = [{ fp: fp0, deltaRz: 0 }, ...(fp90 !== fp0 ? [{ fp: fp90, deltaRz: 90 }] : []), ...turns];

    let best: { x: number; y: number; fp: Footprint; deltaRz: number; score: number } | null = null;
    for (const v of variants) {
      const fp = v.fp;
      const xs = new Set<number>([margin - fp.minX]);
      const ys = new Set<number>([margin - fp.minY]);
      for (const b of inBedTaken) {
        xs.add(b.maxX + gap - fp.minX);
        xs.add(b.minX - fp.minX);
        ys.add(b.maxY + gap - fp.minY);
        ys.add(b.minY - fp.minY);
      }
      for (const b of bed[2] ?? []) {
        xs.add(b.maxX - fp.minX);
        ys.add(b.maxY - fp.minY);
      }
      for (const x of xs) {
        if (x + fp.minX < margin - 1e-4 || x + fp.maxX > bed[0] - margin + 1e-4) continue;
        for (const y of ys) {
          if (y + fp.minY < margin - 1e-4 || y + fp.maxY > bed[1] - margin + 1e-4) continue;
          if (boxOverlaps(x, y, fp, inBedTaken, gap) || !clearOfBlocked(x, y, fp, bed)) continue;
          const newMaxX = Math.max(groupMaxX, x + fp.maxX);
          const newMaxY = Math.max(groupMaxY, y + fp.maxY);
          const score = Math.max(newMaxX, newMaxY) * 100 + newMaxY * 10 + newMaxX;
          if (!best || score < best.score) {
            best = { x, y, fp, deltaRz: v.deltaRz, score };
          }
        }
      }
    }
    return best ? { x: best.x, y: best.y, fp: best.fp, deltaRz: best.deltaRz } : null;
  };

  for (const o of sorted) {
    const fp0 = o.footprint;
    const fp90 = o.footprint90 ?? fp0;
    const chosen = findBestCorner(fp0, fp90, defaultMargin, o.turns) ?? findBestCorner(fp0, fp90, 0, o.turns);
    const [rx, ry, rz] = o.placement.rotation;

    if (chosen) {
      inBedTaken.push({
        minX: chosen.x + chosen.fp.minX,
        maxX: chosen.x + chosen.fp.maxX,
        minY: chosen.y + chosen.fp.minY,
        maxY: chosen.y + chosen.fp.maxY,
      });
      groupMaxX = Math.max(groupMaxX, chosen.x + chosen.fp.maxX);
      groupMaxY = Math.max(groupMaxY, chosen.y + chosen.fp.maxY);
      inBedPlaced.push({
        id: o.id,
        footprint: chosen.fp,
        placement: { ...o.placement, x: chosen.x, y: chosen.y, rotation: [rx, ry, rz + chosen.deltaRz] },
      });
    } else {
      const spot = findOutsideSpot(fp0, overflowTaken, bed, gap);
      overflowTaken.push({
        minX: spot.x + fp0.minX,
        maxX: spot.x + fp0.maxX,
        minY: spot.y + fp0.minY,
        maxY: spot.y + fp0.maxY,
      });
      overflowPlaced.push({
        id: o.id,
        footprint: fp0,
        placement: { ...o.placement, x: spot.x, y: spot.y },
      });
    }
  }

  // Center ONLY the in-bed packed group on the bed (keeping it inside margins).
  if (inBedPlaced.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of inBedPlaced) {
      minX = Math.min(minX, p.placement.x + p.footprint.minX);
      maxX = Math.max(maxX, p.placement.x + p.footprint.maxX);
      minY = Math.min(minY, p.placement.y + p.footprint.minY);
      maxY = Math.max(maxY, p.placement.y + p.footprint.maxY);
    }
    const rawDx = bed[0] / 2 - (minX + maxX) / 2;
    const rawDy = bed[1] / 2 - (minY + maxY) / 2;
    const dx = Math.min(bed[0] - maxX, Math.max(-minX, rawDx));
    const dy = Math.min(bed[1] - maxY, Math.max(-minY, rawDy));
    const fitsMargin = minX + rawDx >= defaultMargin && maxX + rawDx <= bed[0] - defaultMargin && minY + rawDy >= defaultMargin && maxY + rawDy <= bed[1] - defaultMargin;
    const [finalDx, finalDy] = shiftClear(
      inBedPlaced.map((p) => ({ x: p.placement.x, y: p.placement.y, fp: p.footprint })),
      fitsMargin ? rawDx : dx,
      fitsMargin ? rawDy : dy,
      bed,
    );
    for (const p of inBedPlaced) {
      p.placement = { ...p.placement, x: p.placement.x + finalDx, y: p.placement.y + finalDy };
    }
  }

  return [...inBedPlaced, ...overflowPlaced];
}

/** How a volume sits on its part, in the part's own millimetres: it turns and grows with the part. */
export interface Attached {
  /** Its center from the part's center. */
  offset: [number, number, number];
  /** Degrees around X, Y and Z. */
  rotation: [number, number, number];
  scale: [number, number, number];
}

/** Turn and size of a volume, around its own center. */
function attachedMatrix({ offset, rotation: [rx, ry, rz], scale }: Attached): Mat4 {
  return Mat4.translation(...offset)
    .multiply(Mat4.rotationEulerXYZ(rx * DEG, ry * DEG, rz * DEG))
    .multiply(Mat4.scale(...scale));
}

/** Turn and size of a part, without its place. */
function placementTurn({ rotation: [rx, ry, rz], scale, axes }: Placement): Mat4 {
  const [ax, ay, az] = axes ?? [1, 1, 1];
  return Mat4.rotationEulerXYZ(rx * DEG, ry * DEG, rz * DEG).multiply(Mat4.scale(scale * ax, scale * ay, scale * az));
}

const centering = ({ min, max }: MeshReport["bounds"]) => Mat4.translation(-(min.x + max.x) / 2, -(min.y + max.y) / 2, -(min.z + max.z) / 2);

/** Model-to-bed matrix of a volume attached to a part. */
export function volumeMatrix(parent: { placement: Placement; footprint: Footprint }, volume: Attached & { report: MeshReport }): Mat4 {
  return Mat4.translation(parent.placement.x, parent.placement.y, parent.footprint.lift)
    .multiply(placementTurn(parent.placement))
    .multiply(attachedMatrix(volume))
    .multiply(centering(volume.report.bounds));
}

/** Reads a turn and size back from a matrix. A slant (a turned volume on a part stretched to one side) can't be kept. */
function toAttached(m: Mat4): Attached {
  const e = m.elements;
  const clean = (n: number) => Math.round(n * 1e4) / 1e4 + 0;
  const size = [0, 4, 8].map((c) => Math.hypot(e[c]!, e[c + 1]!, e[c + 2]!) || 1) as [number, number, number];
  if (m.determinant() < 0) size[0] = -size[0];
  const r = (row: number, col: number) => e[col * 4 + row]! / size[col]!;
  const ry = Math.asin(Math.min(1, Math.max(-1, r(0, 2))));
  const flat = Math.abs(r(0, 2)) < 0.9999999;
  const rx = flat ? Math.atan2(-r(1, 2), r(2, 2)) : Math.atan2(r(2, 1), r(1, 1));
  const rz = flat ? Math.atan2(-r(0, 1), r(0, 0)) : 0;
  return {
    offset: [clean(e[12]!), clean(e[13]!), clean(e[14]!)],
    rotation: [clean(rx / DEG), clean(ry / DEG), clean(rz / DEG)],
    scale: [clean(size[0]), clean(size[1]), clean(size[2])],
  };
}

/** A volume given straight on the plate (its center from the part's center), as attached to a part placed so. */
export function attachTo(placement: Placement, onPlate: Attached): Attached {
  const { rotation: [rx, ry, rz], scale, axes } = placement;
  const [ax, ay, az] = axes ?? [1, 1, 1];
  // The part's turn and size, undone.
  const back = Mat4.scale(1 / (scale * ax), 1 / (scale * ay), 1 / (scale * az))
    .multiply(Mat4.rotationEulerXYZ(0, 0, -rz * DEG))
    .multiply(Mat4.rotationEulerXYZ(0, -ry * DEG, 0))
    .multiply(Mat4.rotationEulerXYZ(-rx * DEG, 0, 0));
  return toAttached(back.multiply(attachedMatrix(onPlate)));
}

/** Where a volume attached to a part placed so is on the plate, from the part's center. */
export function detachFrom(placement: Placement, attached: Attached): Attached {
  return toAttached(placementTurn(placement).multiply(attachedMatrix(attached)));
}

/**
 * Where a part (or a volume attached to it) ends up after moving by `motion` on the plate,
 * as attached to `to`.
 */
export function carry(from: { placement: Placement; footprint: Footprint }, motion: Mat4, to: { placement: Placement; footprint: Footprint }, volume?: Attached): Attached {
  const onPlate = Mat4.translation(-to.placement.x, -to.placement.y, -to.footprint.lift)
    .multiply(motion)
    .multiply(Mat4.translation(from.placement.x, from.placement.y, from.footprint.lift))
    .multiply(placementTurn(from.placement));
  return attachTo(to.placement, toAttached(volume ? onPlate.multiply(attachedMatrix(volume)) : onPlate));
}

interface Triangles {
  positions: Float32Array;
  indices: Uint32Array;
}

/** A part's mesh with the parts attached to it, in its own coordinates: what rests on the bed and takes up room. */
/** Turn and size of an attached volume, in the frame of [`orientMatrix`] of its part. */
export function orientAttached(placement: Placement, a: Attached & { report: MeshReport }): Mat4 {
  return placementTurn(placement).multiply(attachedMatrix(a)).multiply(centering(a.report.bounds));
}

export function withAttached(mesh: Triangles, report: MeshReport, attached: (Attached & { report: MeshReport; mesh: Triangles })[]): Triangles {
  if (attached.length === 0) return mesh;
  const all = [mesh, ...attached.map((a) => a.mesh)];
  const positions = new Float32Array(all.reduce((n, m) => n + m.positions.length, 0));
  const indices = new Uint32Array(all.reduce((n, m) => n + m.indices.length, 0));
  positions.set(mesh.positions);
  indices.set(mesh.indices);
  const { min, max } = report.bounds;
  let at = mesh.positions.length;
  let tri = mesh.indices.length;
  for (const a of attached) {
    const e = Mat4.translation((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2)
      .multiply(attachedMatrix(a))
      .multiply(centering(a.report.bounds)).elements;
    const p = a.mesh.positions;
    for (let i = 0; i < a.mesh.indices.length; i++) indices[tri++] = a.mesh.indices[i]! + at / 3;
    for (let i = 0; i < p.length; i += 3, at += 3)
      for (let k = 0; k < 3; k++) positions[at + k] = e[k]! * p[i]! + e[4 + k]! * p[i + 1]! + e[8 + k]! * p[i + 2]! + e[12 + k]!;
  }
  return { positions, indices };
}
