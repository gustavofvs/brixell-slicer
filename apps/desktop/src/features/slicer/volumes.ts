import { detachFrom, footprint, orientMatrix, withAttached, type Attached, type Footprint, type Placement } from "./geometry";
import { volumeSlot, type ObjectVolume, type PlateObject, type VolumeKind } from "./state";
import type { ModelInfo } from "./types";

/** Colors of the attached volumes on the plate and in the lists, as in Orca. */
export const VOLUME_COLORS: Record<VolumeKind, string> = {
  part: "#9aa4b2",
  negative: "#5c6370",
  modifier: "#f2c94c",
  supportBlocker: "#eb5757",
  supportEnforcer: "#27ae60",
};

/** A volume's color: the filament's for what prints with one, else its kind's. */
export const volumeColor = (part: PlateObject, v: ObjectVolume, slots: string[]) =>
  slots[(volumeSlot(v) ?? (v.kind === "part" ? part.filament : 0)) - 1] ?? VOLUME_COLORS[v.kind];

/** Meshes at hand, by model id. */
type Buffers = { positions: Float32Array; indices: Uint32Array };
type Lookup = (id: number) => Buffers | undefined;
type Whole = Pick<PlateObject, "id" | "report" | "volumes">;

/** Volumes that change the shape itself, not only how it prints. */
export const isSolid = (v: ObjectVolume) => v.kind === "part" || v.kind === "negative";

/** A part's mesh with the parts attached to it; undefined until it is loaded. */
export function wholeMesh(part: Whole, lookup: Lookup): Buffers | undefined {
  const mesh = lookup(part.id);
  if (!mesh) return undefined;
  const attached = (part.volumes ?? []).flatMap((v) => {
    const m = v.kind === "part" ? lookup(v.id) : undefined;
    return m ? [{ ...v, mesh: m }] : [];
  });
  return withAttached(mesh, part.report, attached);
}

/** Rays past this many wait for nobody: the shape is then read with what is hidden in it. */
const MAX_RAYS = 20_000_000;

const shells = new WeakMap<ObjectVolume[], { of: Buffers; loaded: number; mesh: Buffers }>();

/**
 * A part's mesh with the parts attached to it, without the faces one hides
 * inside the other: a text sunk into a lid has an underside nobody prints.
 */
export function outerMesh(part: Whole, lookup: Lookup): Buffers | undefined {
  const base = lookup(part.id);
  const solids = (part.volumes ?? []).filter((v) => v.kind === "part" && lookup(v.id));
  if (!base || !part.volumes || solids.length === 0) return base;
  const known = shells.get(part.volumes);
  if (known?.of.positions === base.positions && known.loaded === solids.length) return known.mesh;
  const whole = wholeMesh(part, lookup)!;
  const own = base.indices.length;
  const [body, added] = [whole.indices.subarray(0, own), whole.indices.subarray(own)];
  const mesh =
    (body.length / 3) * (added.length / 3) * 2 > MAX_RAYS
      ? whole
      : { positions: whole.positions, indices: Uint32Array.from([...outside(whole.positions, body, added), ...outside(whole.positions, added, body)]) };
  shells.set(part.volumes, { of: base, loaded: solids.length, mesh });
  return mesh;
}

/** The triangles of `own` that don't look into the solid made by `other`. */
function outside(p: Float32Array, own: Uint32Array, other: Uint32Array): number[] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const i of other)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, p[i * 3 + k]!);
      max[k] = Math.max(max[k]!, p[i * 3 + k]!);
    }
  const kept: number[] = [];
  for (let t = 0; t < own.length; t += 3) {
    const [a, b, c] = [own[t]! * 3, own[t + 1]! * 3, own[t + 2]! * 3];
    const u = [0, 1, 2].map((k) => p[b + k]! - p[a + k]!) as [number, number, number];
    const v = [0, 1, 2].map((k) => p[c + k]! - p[a + k]!) as [number, number, number];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const len = Math.hypot(...n) || 1;
    // Just in front of the face: two faces that touch hide each other too.
    const at = [0, 1, 2].map((k) => (p[a + k]! + p[b + k]! + p[c + k]!) / 3 + (n[k]! / len) * 0.02) as [number, number, number];
    const near = at.every((x, k) => x > min[k]! && x < max[k]!);
    if (!near || !inside(p, other, at)) kept.push(own[t]!, own[t + 1]!, own[t + 2]!);
  }
  return kept;
}

/** Whether a point is inside a solid: a line from it goes through an odd number of faces. */
function inside(p: Float32Array, tris: Uint32Array, [x, y, z]: [number, number, number]): boolean {
  // Slightly off the axes, so it doesn't run along the edges of a box.
  const [dx, dy] = [0.0123, 0.0457];
  let odd = false;
  for (let t = 0; t < tris.length; t += 3) {
    // Seen along the line, the solid is flat and the point is the origin.
    const flat = (i: number) => {
      const h = p[i + 2]! - z;
      return [p[i]! - x - h * dx, p[i + 1]! - y - h * dy, h] as const;
    };
    const [a, b, c] = [flat(tris[t]! * 3), flat(tris[t + 1]! * 3), flat(tris[t + 2]! * 3)];
    const [wa, wb, wc] = [b[0] * c[1] - b[1] * c[0], c[0] * a[1] - c[1] * a[0], a[0] * b[1] - a[1] * b[0]];
    if (!((wa > 0 && wb > 0 && wc > 0) || (wa < 0 && wb < 0 && wc < 0))) continue;
    if ((wa * a[2] + wb * b[2] + wc * c[2]) / (wa + wb + wc) > 0) odd = !odd;
  }
  return odd;
}

/** Room a part takes when placed so, with the parts attached to it. */
export function wholeFootprint(part: Whole, placement: Placement, lookup: Lookup): Footprint | undefined {
  const mesh = wholeMesh(part, lookup);
  return mesh && footprint(mesh.positions, orientMatrix(part.report, placement));
}

/** Whether an attached volume is near enough to touch a model placed straight on the plate. */
export function reaches(v: ObjectVolume, model: ModelInfo): boolean {
  const { min, max } = v.report.bounds;
  const radius = Math.hypot((max.x - min.x) * v.scale[0], (max.y - min.y) * v.scale[1], (max.z - min.z) * v.scale[2]) / 2;
  const b = model.report.bounds;
  const half = [(b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2, (b.max.z - b.min.z) / 2];
  return v.offset.every((o, i) => Math.abs(o) <= half[i]! + radius);
}

/** The volumes of a part, attached to a model cut or made out of it (in plate coordinates), still where they were on the plate. */
export function carryVolumes(from: PlateObject, volumes: ObjectVolume[], to: ModelInfo): ObjectVolume[] {
  const { min, max } = to.report.bounds;
  const shift = [from.placement.x - (min.x + max.x) / 2, from.placement.y - (min.y + max.y) / 2, from.footprint.lift - (min.z + max.z) / 2] as const;
  return volumes.map((v) => {
    const on: Attached = detachFrom(from.placement, v);
    return { ...v, ...on, offset: [on.offset[0] + shift[0], on.offset[1] + shift[1], on.offset[2] + shift[2]] };
  });
}
