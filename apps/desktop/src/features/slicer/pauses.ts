/**
 * Pauses set on the preview (Orca's "add pause at this layer"). Kept as layer
 * heights in mm, not indexes, so they survive a re-slice; the G-code gets the
 * printer's pause command (M600 on the Kobra 4) before that layer.
 */

const EPS = 0.005;

/** Index of the layer a pause at height `z` lands on: the first at or above it. */
export function pauseLayer(layerZ: readonly number[], z: number): number {
  const i = layerZ.findIndex((lz) => lz + EPS >= z);
  return i;
}

/** Adds a pause at this height, or takes it away if there is one. */
export function togglePause(pauses: readonly number[], z: number): number[] {
  const has = pauses.some((p) => Math.abs(p - z) < EPS);
  const next = has ? pauses.filter((p) => Math.abs(p - z) >= EPS) : [...pauses, Math.round(z * 1000) / 1000];
  return next.sort((a, b) => a - b);
}

export function hasPause(pauses: readonly number[], z: number): boolean {
  return pauses.some((p) => Math.abs(p - z) < EPS);
}

/** Pauses still inside a print this tall (a re-slice can make it shorter). */
export function keepPauses(pauses: readonly number[], maxZ: number): number[] {
  return pauses.filter((p) => p <= maxZ + EPS);
}
