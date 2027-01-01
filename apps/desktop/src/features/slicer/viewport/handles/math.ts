import { Vector3, type Ray } from "three";

/** How far along the line through `at` the pointer's ray passes closest to it. Null when it looks straight down the line. */
export function alongLine(ray: Ray, at: Vector3, dir: Vector3): number | null {
  const b = ray.direction.dot(dir);
  const d = 1 - b * b;
  if (d < 1e-3) return null;
  const w = at.clone().sub(ray.origin);
  return (b * ray.direction.dot(w) - dir.dot(w)) / d;
}

/** Shortest distance from the ray to the segment that leaves `at` towards `dir`. */
export function rayToSegment(ray: Ray, at: Vector3, dir: Vector3, length: number): number {
  return Math.sqrt(ray.distanceSqToSegment(at, at.clone().addScaledVector(dir, length)));
}

/** The smaller turn between two angles, so a drag that goes past half a turn keeps counting. */
export function turnBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Two directions across a ring's axis: an angle counted from the first to the second turns by the right hand. */
export function ringPlane(axis: Vector3): [Vector3, Vector3] {
  const start = Math.abs(axis.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1);
  const u = start.addScaledVector(axis, -start.dot(axis)).normalize();
  return [u, axis.clone().cross(u)];
}

/** Where a point sits around the ring. */
export function angleOn([u, v]: [Vector3, Vector3], fromCenter: Vector3): number {
  return Math.atan2(fromCenter.dot(v), fromCenter.dot(u));
}

export const snap = (value: number, step: number) => Math.round(value / step) * step;
