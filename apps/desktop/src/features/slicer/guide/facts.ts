import { analyzeMeshPrintability, orientMatrix, type Placement } from "../geometry";
import type { MeshBuffers } from "../preparePerfect";
import type { Falls } from "../supportNeed";
import type { ObjectVolume } from "../state";
import type { MeshReport } from "../types";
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
}

const BINS = 36;
const ON_PLATE_MM = 0.5;
const SLENDER_MM = 60;
const SLENDER_RATIO = 5;
/** Triangles looked at per part: enough for shares, quick on dense ones. */
const SAMPLES = 60_000;

interface Surface {
  total: number;
  sloped: number;
  flatTop: number;
  flatUnder: number;
  /** Area of upright walls by the direction they face. */
  walls: Float64Array;
}

/** Areas of a part as it stands on the plate, by which way they face. */
function surfaceOf(mesh: MeshBuffers, report: MeshReport, placement: Placement): Surface {
  const m = orientMatrix(report, placement).elements;
  const { positions, indices } = mesh;
  const out: Surface = { total: 0, sloped: 0, flatTop: 0, flatUnder: 0, walls: new Float64Array(BINS) };
  const count = Math.floor(indices.length / 3);
  const step = Math.max(1, Math.ceil(count / SAMPLES));
  const mirrored = (placement.axes?.[0] ?? 1) * (placement.axes?.[1] ?? 1) * (placement.axes?.[2] ?? 1) < 0 ? -1 : 1;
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
    else if (Math.abs(up) <= 0.17) {
      const bin = Math.floor(((Math.atan2(ny, nx) + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
      out.walls[bin] = out.walls[bin]! + area;
    }
  }
  for (const [z, area] of under) if (z > floor + ON_PLATE_MM) out.flatUnder += area;
  return out;
}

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
  }
  facts.slopedShare = total > 0 ? sloped / total : 0;
  return facts;
}
