import { analyzeMeshPrintability, downLocalOf, orientMatrix, type Placement } from "../geometry";
import type { MeshBuffers } from "../preparePerfect";
import type { Falls } from "../supportNeed";
import { postureOf } from "../posture";
import type { ObjectVolume } from "../state";
import type { MeshReport } from "../types";
import { readSections, type Sections } from "./sections";
import { outerMesh } from "../volumes";

/** What Brix sees in the parts before choosing how to print them. */
export interface PartFacts {
  /** Largest side of the largest part, mm. */
  largestMm: number;
  heightMm: number;
  /** Share of the surface that leans, where layers show as steps (0–1). */
  slopedShare: number;
  /** Flat surface facing up, mm²: what ironing smooths. */
  flatTopMm2: number;
  /** Flat surface facing down in the air, mm²: what supports hold up. */
  flatUnderMm2: number;
  /** Tall on a small base: it sways while it prints. */
  slender: boolean;
  /** Walls that go round with no corner to hide the seam in. */
  roundWalls: boolean;
  needsSupports: boolean;
  lowAdhesion: boolean;
  /** Thinnest wall under two line widths, mm; null when every wall is thicker. */
  thinWallMm: number | null;
  /** Smallest upright round hole, mm; null when there is none. */
  holeMm: number | null;
  /** Open on top with a closed bottom: a cup, a pot, a tray. */
  vessel: boolean;
  /** Smallest separate foot on the bed, mm²; 0 when unknown. */
  footMm2: number;
  /** Ends in a tip so small that each layer needs time to cool. */
  pointed: boolean;
  /** Largest layer of one part, mm²: what pulls on the bed as it shrinks. */
  bulkMm2: number;
  /** How much of the box around the part it fills (0–1); 1 when unknown. Hooks and brackets fill little of it. */
  solid: number;
  /** Share of the height (0–1) where the nozzle goes from one piece to another through the air, and may leave strings. */
  apart: number;
}

const BINS = 36;
const ON_PLATE_MM = 0.5;
const SLENDER_MM = 60;
const SLENDER_RATIO = 5;
/** Triangles looked at per part: enough for shares, quick on dense ones. */
const SAMPLES = 60_000;
/** Denser than this is not cut level by level: a light copy stands in for dense parts anyway. */
const MOST_CUT = 600_000;
const TIP_MM2 = 30;

interface Surface {
  total: number;
  sloped: number;
  flatTop: number;
  flatUnder: number;
  /** Area of upright walls by the direction they face. */
  walls: Float64Array;
}

const mirrorOf = (placement: Placement) => ((placement.axes?.[0] ?? 1) * (placement.axes?.[1] ?? 1) * (placement.axes?.[2] ?? 1) < 0 ? -1 : 1);

/** The part as it stands on the plate, cut level by level. */
function sectionsOf(mesh: MeshBuffers, report: MeshReport, placement: Placement): Sections | null {
  const { positions, indices } = mesh;
  const count = Math.floor(indices.length / 3);
  if (count > MOST_CUT) return null;
  const m = orientMatrix(report, placement).elements;
  const mirrored = mirrorOf(placement);
  const points = new Float32Array(count * 9);
  const normals = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const o = i * 9;
    for (let k = 0; k < 3; k++) {
      const v = indices[i * 3 + k]! * 3;
      for (let a = 0; a < 3; a++) points[o + k * 3 + a] = m[a]! * positions[v]! + m[4 + a]! * positions[v + 1]! + m[8 + a]! * positions[v + 2]!;
    }
    const [ux, uy, uz] = [points[o + 3]! - points[o]!, points[o + 4]! - points[o + 1]!, points[o + 5]! - points[o + 2]!];
    const [vx, vy, vz] = [points[o + 6]! - points[o]!, points[o + 7]! - points[o + 1]!, points[o + 8]! - points[o + 2]!];
    normals[i * 2] = (uy * vz - uz * vy) * mirrored;
    normals[i * 2 + 1] = (uz * vx - ux * vz) * mirrored;
  }
  return readSections(points, normals);
}

/** Areas of a part as it stands on the plate, by which way they face. */
function surfaceOf(mesh: MeshBuffers, report: MeshReport, placement: Placement): Surface {
  const m = orientMatrix(report, placement).elements;
  const { positions, indices } = mesh;
  const out: Surface = { total: 0, sloped: 0, flatTop: 0, flatUnder: 0, walls: new Float64Array(BINS) };
  const count = Math.floor(indices.length / 3);
  const step = Math.max(1, Math.ceil(count / SAMPLES));
  const mirrored = mirrorOf(placement);
  const p = new Float64Array(9);
  /** Flat undersides by height: the lowest ones are the base, known only at the end. */
  const under: [z: number, area: number][] = [];
  let floor = Infinity;
  for (let i = 0; i < count; i += step) {
    for (let k = 0; k < 3; k++) {
      const v = indices[i * 3 + k]! * 3;
      const x = positions[v]!;
      const y = positions[v + 1]!;
      const z = positions[v + 2]!;
      for (let a = 0; a < 3; a++) p[k * 3 + a] = m[a]! * x + m[4 + a]! * y + m[8 + a]! * z;
    }
    floor = Math.min(floor, p[2]!, p[5]!, p[8]!);
    const ux = p[3]! - p[0]!;
    const uy = p[4]! - p[1]!;
    const uz = p[5]! - p[2]!;
    const vx = p[6]! - p[0]!;
    const vy = p[7]! - p[1]!;
    const vz = p[8]! - p[2]!;
    const nx = (uy * vz - uz * vy) * mirrored;
    const ny = (uz * vx - ux * vz) * mirrored;
    const nz = (ux * vy - uy * vx) * mirrored;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    const area = (len / 2) * step;
    const up = nz / len;
    out.total += area;
    if (up > 0.996) out.flatTop += area;
    else if (up < -0.996) under.push([p[2]!, area]);
    else if (Math.abs(up) > 0.17 && Math.abs(up) < 0.985) out.sloped += area;
    if (Math.abs(up) <= LEANING) {
      const bin = Math.floor(((Math.atan2(ny, nx) + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
      out.walls[bin] = out.walls[bin]! + area;
    }
  }
  for (const [z, area] of under) if (z > floor + ON_PLATE_MM) out.flatUnder += area;
  return out;
}

/** Walls lean this much and still count as walls that go round: a vase swells and narrows. */
const LEANING = 0.35;

/** Walls facing most directions about evenly: a vase, a cup, a knob. */
function isRound(s: Surface): boolean {
  const walls = s.walls.reduce((sum, a) => sum + a, 0);
  if (walls < s.total * 0.15) return false;
  const facing = s.walls.filter((a) => a > (walls / BINS) * 0.3).length;
  return facing >= BINS * 0.7 && Math.max(...s.walls) < walls * 0.15;
}

export interface FactsPart {
  id: number;
  report: MeshReport;
  placement: Placement;
  volumes?: ObjectVolume[];
  footprint: { minX: number; maxX: number; minY: number; maxY: number; height: number };
}

/**
 * Reads the parts as they will stand on the plate. `thinWalls` has each part's
 * thinnest wall as drawn (before its scale), when there is one.
 */
export function readParts(
  parts: readonly FactsPart[],
  meshLookup: (id: number) => MeshBuffers | undefined,
  overhangDeg: number,
  thinWalls: ReadonlyMap<number, number> = new Map(),
  falls?: Falls,
): PartFacts {
  const facts: PartFacts = {
    largestMm: 0,
    heightMm: 0,
    slopedShare: 0,
    flatTopMm2: 0,
    flatUnderMm2: 0,
    slender: false,
    roundWalls: false,
    needsSupports: false,
    lowAdhesion: false,
    thinWallMm: null,
    holeMm: null,
    vessel: false,
    footMm2: 0,
    pointed: false,
    bulkMm2: 0,
    solid: 1,
    apart: parts.length > 1 ? 1 : 0,
  };
  let total = 0;
  let sloped = 0;
  for (const part of parts) {
    const { footprint: fp, placement } = part;
    facts.heightMm = Math.max(facts.heightMm, fp.height);
    facts.largestMm = Math.max(facts.largestMm, fp.maxX - fp.minX, fp.maxY - fp.minY, fp.height);
    const base = Math.min(fp.maxX - fp.minX, fp.maxY - fp.minY);
    facts.slender ||= fp.height > SLENDER_MM && fp.height > base * SLENDER_RATIO;
    const thin = thinWalls.get(part.id);
    if (thin !== undefined) {
      const mm = thin * placement.scale * Math.min(...(placement.axes ?? [1, 1, 1]).map(Math.abs));
      facts.thinWallMm = Math.min(facts.thinWallMm ?? Infinity, mm);
    }
    const [sx, sy, sz] = placement.axes ?? [1, 1, 1];
    const box = (fp.maxX - fp.minX) * (fp.maxY - fp.minY) * fp.height;
    const share = Math.abs(part.report.volumeMm3 * placement.scale ** 3 * sx * sy * sz) / box;
    if (share > 0 && share < facts.solid) facts.solid = share;
    const mesh = outerMesh(part, meshLookup);
    if (!mesh || mesh.indices.length < 3) continue;
    const surface = surfaceOf(mesh, part.report, placement);
    total += surface.total;
    sloped += surface.sloped;
    facts.flatTopMm2 += surface.flatTop;
    facts.flatUnderMm2 = Math.max(facts.flatUnderMm2, surface.flatUnder);
    facts.roundWalls ||= isRound(surface);
    const print = analyzeMeshPrintability(mesh.positions, mesh.indices, placement, overhangDeg);
    facts.needsSupports ||= falls?.(part) ?? print.needsSupports;
    facts.lowAdhesion ||= print.lowAdhesion;
    const { scale, axes = [1, 1, 1], rotation } = placement;
    const posture = postureOf(mesh.positions, mesh.indices, downLocalOf(rotation), [scale * axes[0], scale * axes[1], scale * axes[2]]);
    facts.apart = Math.max(facts.apart, posture?.apart ?? 0);
    const cut = sectionsOf(mesh, part.report, placement);
    if (!cut) continue;
    if (cut.holeMm !== null) facts.holeMm = Math.min(facts.holeMm ?? Infinity, cut.holeMm);
    facts.vessel ||= cut.vessel;
    if (cut.footMm2 > 0) facts.footMm2 = Math.min(facts.footMm2 || Infinity, cut.footMm2);
    facts.pointed ||= cut.tipMm2 < TIP_MM2;
    facts.bulkMm2 = Math.max(facts.bulkMm2, cut.bulkMm2);
  }
  facts.slopedShare = total > 0 ? sloped / total : 0;
  return facts;
}
