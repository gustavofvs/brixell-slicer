import { carry, detachFrom, findFreeSpot, type Attached, type BedArea, boxOf } from "../geometry";
import { Mat4 } from "../math3d";
import { add, cross, dot, size, sub, unit, type Feature } from "../measure/features";
import type { MeshData } from "../api";
import { meshCache } from "../meshCache";
import type { V3 } from "../paint";
import type { ObjectVolume, PlateObject } from "../state";
import { wholeFootprint } from "../volumes";

/** A face, a circle, a corner or an edge, and the piece it is on. */
export interface Hold {
  feature: Feature;
  object: number;
  /** Id of the attached part it is on; null on the object's own mesh. */
  part: number | null;
}

export interface Fit {
  /** Faces look the same way instead of at each other. */
  flip: boolean;
  /** Turn of the moved piece around the way the faces look, degrees. */
  turn: number;
  /** Air between them, mm; below zero one goes into the other. */
  gap: number;
  /** Middle on middle; else the piece only goes straight to the other face. */
  centered: boolean;
}

export const FIT: Fit = { flip: false, turn: 0, gap: 0, centered: true };

const middles = new WeakMap<Float32Array, V3>();

/** The middle of a face, by area. */
function middleOf(skin: Float32Array): V3 {
  const known = middles.get(skin);
  if (known) return known;
  let sum: V3 = [0, 0, 0];
  let total = 0;
  for (let i = 0; i < skin.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k): V3 => [skin[i + k]!, skin[i + k + 1]!, skin[i + k + 2]!]) as [V3, V3, V3];
    const area = size(cross(sub(b, a), sub(c, a)));
    sum = add(sum, add(add(a, b), c), area / 3);
    total += area;
  }
  const middle: V3 = total > 0 ? [sum[0] / total, sum[1] / total, sum[2] / total] : [skin[0]!, skin[1]!, skin[2]!];
  middles.set(skin, middle);
  return middle;
}

/** The point of a feature that goes onto the other's. */
export function anchorOf(f: Feature): V3 {
  if (f.kind === "plane") return middleOf(f.skin);
  if (f.kind === "circle") return f.center;
  return f.kind === "edge" ? add(f.a, sub(f.b, f.a), 0.5) : f.at;
}

const facing = (f: Feature): V3 | null => (f.kind === "plane" || f.kind === "circle" ? f.normal : null);

/** A turn of `angle` radians around a unit axis. */
function turned([x, y, z]: V3, angle: number): Mat4 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const k = 1 - c;
  return new Mat4([c + x * x * k, y * x * k + z * s, z * x * k - y * s, 0, x * y * k - z * s, c + y * y * k, z * y * k + x * s, 0, x * z * k + y * s, y * z * k - x * s, c + z * z * k, 0, 0, 0, 0, 1]);
}

/** The shortest turn that brings `from` to look along `to`. */
function aim(from: V3, to: V3): Mat4 {
  const axis = cross(from, to);
  const s = size(axis);
  if (s > 1e-9) return turned(unit(axis), Math.atan2(s, dot(from, to)));
  if (dot(from, to) > 0) return new Mat4();
  // Straight back: around any axis square to it, the upright one when there is a choice.
  return turned(unit(cross(from, Math.abs(from[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), Math.PI);
}

/** How the piece of `one` moves on the plate to meet `two`. Corners and edges only slide; faces and circles turn to meet too. */
export function motionOf(one: Feature, two: Feature, { flip, turn, gap, centered }: Fit): Mat4 {
  const [from, to] = [anchorOf(one), anchorOf(two)];
  const [n, m] = [facing(one), facing(two)];
  if (!n || !m) return Mat4.translation(...sub(to, from));
  const aimed = turned(m, (turn * Math.PI) / 180).multiply(aim(n, flip ? m : [-m[0], -m[1], -m[2]]));
  const target = centered ? add(to, m, gap) : add(from, m, dot(sub(to, from), m) + gap);
  return Mat4.translation(...target)
    .multiply(aimed)
    .multiply(Mat4.translation(-from[0], -from[1], -from[2]));
}

/** Whether two holds can be put together: not on the same piece. */
export const canMeet = (a: Hold, b: Hold) => a.object !== b.object || a.part !== b.part;

/** What moves: an attached part on its own when the other hold is in the same object, else the whole object. */
export const movesAlone = (one: Hold, two: Hold) => one.object === two.object;

/** The mirror of a rigid motion. */
function undone(m: Mat4): Mat4 {
  const e = m.elements;
  const t: V3 = [e[12]!, e[13]!, e[14]!];
  const r: [V3, V3, V3] = [
    [e[0]!, e[1]!, e[2]!],
    [e[4]!, e[5]!, e[6]!],
    [e[8]!, e[9]!, e[10]!],
  ];
  return new Mat4([r[0][0], r[1][0], r[2][0], 0, r[0][1], r[1][1], r[2][1], 0, r[0][2], r[1][2], r[2][2], 0, -dot(r[0], t), -dot(r[1], t), -dot(r[2], t), 1]);
}

const withRoom = (o: PlateObject): PlateObject => ({ ...o, footprint: wholeFootprint(o, o.placement, meshCache.getAny) ?? o.footprint });

/** The parts of the plate once the piece of `one` has met `two`: both are one object from then on, so nothing falls to the plate. */
export function assembled(objects: PlateObject[], one: Hold, two: Hold, fit: Fit): PlateObject[] {
  const [a, b] = [one, two].map((h) => objects.find((o) => o.id === h.object));
  if (!a || !b) return objects;
  const motion = motionOf(one.feature, two.feature, fit);
  if (a === b) {
    // The object's own mesh stays where it is: the other piece comes to it instead.
    const [part, way] = one.part === null ? [two.part, undone(motion)] : [one.part, motion];
    const volumes = (a.volumes ?? []).map((v) => (v.id === part ? { ...v, ...carry(a, way, a, v) } : v));
    return objects.map((o) => (o === a ? withRoom({ ...a, volumes }) : o));
  }
  const { id, name, source, report } = a;
  const own: ObjectVolume = { id, name, source, report, kind: "part", ...carry(a, motion, b), settings: {}, ...(a.filament === b.filament ? {} : { filament: a.filament }) };
  const along = (a.volumes ?? []).map((v): ObjectVolume => ({
    ...v,
    ...carry(a, motion, b, v),
    // What printed with the object's filament keeps it.
    ...(v.kind === "part" && !v.filament && a.filament !== b.filament ? { filament: a.filament } : {}),
  }));
  const whole = withRoom({ ...b, volumes: [...(b.volumes ?? []), own, ...along] });
  return objects.filter((o) => o !== a).map((o) => (o === b ? whole : o));
}

/** An attached part as an object of its own again, on a free spot of the plate. */
export function detached(objects: PlateObject[], from: number, part: number, bed: BedArea, gap: number): PlateObject[] {
  const object = objects.find((o) => o.id === from);
  const volume = object?.volumes?.find((v) => v.id === part);
  if (!object || !volume) return objects;
  const { rotation, scale } = detachFrom(object.placement, volume);
  const { id, name, source, report } = volume;
  const alone = withRoom({
    id,
    name,
    source,
    report,
    filament: volume.filament ?? object.filament,
    placement: { x: 0, y: 0, rotation, scale: 1, ...(scale.every((s) => s === 1) ? {} : { axes: scale }) },
    footprint: object.footprint,
    addedAt: performance.now(),
  });
  const left = (object.volumes ?? []).filter((v) => v !== volume);
  const rest = withRoom({ ...object, volumes: left.length > 0 ? left : undefined });
  const others = objects.map((o) => (o === object ? rest : o));
  return [...others, { ...alone, placement: { ...alone.placement, ...findFreeSpot(alone.footprint, others.map(boxOf), bed, gap) } }];
}

/** How far each attached part goes from its place in the exploded view, on the plate: away from the object's own middle, `by` times as far as it is. */
export function spreadOf(object: PlateObject, volume: Attached & { report: ObjectVolume["report"] }, by: number): V3 {
  const { offset } = detachFrom(object.placement, volume);
  // One inside the other has no side to go to: up.
  const way: V3 = size(offset) < 1 ? [0, 0, object.footprint.height] : offset;
  return [way[0] * by, way[1] * by, way[2] * by];
}

/** How much the whole object rises so no part of it sinks into the plate when spread. */
export function riseOf(object: PlateObject, by: number, lookup: (id: number) => MeshData | undefined): number {
  if (by <= 0) return 0;
  let low = 0;
  for (const v of object.volumes ?? []) {
    if (v.kind !== "part" || !lookup(v.id)) continue;
    const [, , z] = spreadOf(object, v, by);
    // Its lowest point is at the plate or above while together.
    low = Math.min(low, z);
  }
  return 0 - low;
}

