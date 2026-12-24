import { detachFrom, footprint, orientMatrix, withAttached, type Attached, type Footprint, type Placement } from "./geometry";
import type { ObjectVolume, PlateObject, VolumeKind } from "./state";
import type { ModelInfo } from "./types";

/** Colors of the attached volumes on the plate and in the lists, as in Orca. */
export const VOLUME_COLORS: Record<VolumeKind, string> = {
  part: "#9aa4b2",
  negative: "#5c6370",
  modifier: "#f2c94c",
  supportBlocker: "#eb5757",
  supportEnforcer: "#27ae60",
};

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
