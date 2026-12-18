/** A point on a part's surface, in plate millimetres (x, y, z). */
export type MeasurePoint = [number, number, number];

export function distance(a: MeasurePoint, b: MeasurePoint): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Adds a clicked point: the first two make a measure, a third starts over. */
export function addPoint(points: MeasurePoint[], p: MeasurePoint): MeasurePoint[] {
  return points.length >= 2 ? [p] : [...points, p];
}
