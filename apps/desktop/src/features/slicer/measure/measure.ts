import type { V3 } from "../paint";
import { add, cross, dot, far, onSegment, sub, unit, type Feature } from "./features";

export interface Measure {
  /** The shortest way between the two, and where it runs. */
  distance?: { from: V3; to: V3; mm: number };
  /** Degrees, 0 to 90. */
  angle?: number;
}

/** Two directions closer than this (degrees) are parallel. */
const PARALLEL = 0.1;

const way = (from: V3, to: V3): Measure => ({ distance: { from, to, mm: far(from, to) } });

/** Smallest angle between two directions, whichever way they point. */
function angleOf(a: V3, b: V3): number {
  // From both sine and cosine: near 0 a cosine alone has no precision.
  const s = Math.hypot(...cross(a, b));
  return (Math.atan2(s, Math.abs(dot(a, b))) * 180) / Math.PI;
}

const toPlane = (p: V3, plane: { at: V3; normal: V3 }): V3 => add(p, plane.normal, -dot(sub(p, plane.at), plane.normal));

/** Closest points of two stretches that are not parallel. */
function between(a: { a: V3; b: V3 }, b: { a: V3; b: V3 }): [V3, V3] {
  const [u, v, w] = [sub(a.b, a.a), sub(b.b, b.a), sub(a.a, b.a)];
  const [uu, uv, vv, uw, vw] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)];
  const s = Math.min(1, Math.max(0, (uv * vw - vv * uw) / (uu * vv - uv * uv || 1)));
  const q = onSegment(add(a.a, u, s), b.a, b.b);
  return [onSegment(q, a.a, a.b), q];
}

/** What there is to say about two features together. Circles count by their center. */
export function measure(one: Feature, two: Feature): Measure {
  const point = (f: Feature): V3 | null => (f.kind === "point" ? f.at : f.kind === "circle" ? f.center : null);
  const [p, q] = [point(one), point(two)];
  if (p && q) return way(p, q);
  if (q) {
    // The point first, and the way still goes from `one` to `two`.
    const back = measure(two, one).distance!;
    return way(back.to, back.from);
  }
  if (two.kind === "plane") {
    if (p) return way(p, toPlane(p, two));
    if (one.kind === "plane") {
      const angle = angleOf(one.normal, two.normal);
      return angle < PARALLEL ? { angle: 0, ...way(one.at, toPlane(one.at, two)) } : { angle };
    }
    if (one.kind === "edge") {
      const angle = 90 - angleOf(unit(sub(one.b, one.a)), two.normal);
      const middle = add(one.a, sub(one.b, one.a), 0.5);
      return angle < PARALLEL ? { angle: 0, ...way(middle, toPlane(middle, two)) } : { angle };
    }
  }
  if (two.kind === "edge") {
    const along = unit(sub(two.b, two.a));
    // To the line the edge is on, also past its ends: that is the gap people mean.
    const onLine = (from: V3) => add(two.a, along, dot(sub(from, two.a), along));
    if (p) return way(p, onLine(p));
    if (one.kind === "edge") {
      const angle = angleOf(unit(sub(one.b, one.a)), along);
      if (angle < PARALLEL) {
        const middle = add(one.a, sub(one.b, one.a), 0.5);
        return { angle: 0, ...way(middle, onLine(middle)) };
      }
      const [from, to] = between(one, two);
      return { angle, ...way(from, to) };
    }
  }
  // A face first and an edge second.
  const back = measure(two, one);
  return { ...back, ...(back.distance ? way(back.distance.to, back.distance.from) : {}) };
}

/** Adds a clicked feature: the first two make a measure, a third starts over. */
export const addFeature = (picked: Feature[], f: Feature): Feature[] => (picked.length >= 2 ? [f] : [...picked, f]);
