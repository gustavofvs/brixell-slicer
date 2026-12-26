/**
 * Purge between filaments (Orca's "Flushing volumes"): how many mm³ the
 * printer pushes out when it swaps one ACE slot for another.
 */

export interface FlushSettings {
  /** volumes[from][to] in mm³; null = worked out from the slot colors. */
  volumes: number[][] | null;
  /** Scales every volume (Orca's flush multiplier). */
  multiplier: number;
}

export const DEFAULT_FLUSH: FlushSettings = { volumes: null, multiplier: 1 };
/** Largest volume the window accepts, as Anycubic Slicer Next. */
export const MAX_FLUSH = 900;

function rgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1]!, 16) : 0xcccccc;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Perceived lightness, 0 (black) to 1 (white). */
function lightness([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const y = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  // CIE L*, scaled to 0..1: closer to how the eye sees a leftover tint.
  return (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y) / 100;
}

/**
 * Volume to go from one color to another. A dark color leaves a tint that a
 * light one shows, so going darker → lighter purges much more; close colors
 * purge little.
 */
export function flushBetween(from: string, to: string): number {
  if (from.toLowerCase() === to.toLowerCase()) return 0;
  const a = rgb(from);
  const b = rgb(to);
  const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.hypot(255, 255, 255);
  const brighter = Math.max(0, lightness(b) - lightness(a));
  const volume = 80 + 170 * distance + 420 * brighter;
  return Math.min(MAX_FLUSH, Math.round(volume / 5) * 5);
}

/** The whole matrix from the slot colors. */
export function autoFlush(colors: string[]): number[][] {
  return colors.map((from) => colors.map((to) => flushBetween(from, to)));
}

/** The matrix in use: the user's, grown or cut to the slots, or the automatic one. */
export function flushMatrix(flush: FlushSettings, colors: string[]): number[][] {
  if (!flush.volumes) return autoFlush(colors);
  return colors.map((from, i) => colors.map((to, j) => (i === j ? 0 : (flush.volumes![i]?.[j] ?? flushBetween(from, to)))));
}

/** The user's matrix without one slot (from 0). */
export function dropSlot(flush: FlushSettings, slot: number): FlushSettings {
  if (!flush.volumes) return flush;
  const volumes = flush.volumes.filter((_, i) => i !== slot).map((row) => row.filter((_, j) => j !== slot));
  return { ...flush, volumes };
}

/** The user's matrix with each slot (from 0) moved to where `to` says, for as many slots as `colors`. */
export function moveFlush(flush: FlushSettings, to: number[], colors: string[]): FlushSettings {
  if (!flush.volumes) return flush;
  const from = colors.map((_, i) => to.indexOf(i));
  const volumes = colors.map((a, i) => colors.map((b, j) => (i === j ? 0 : (flush.volumes![from[i]!]?.[from[j]!] ?? flushBetween(a, b)))));
  return { ...flush, volumes };
}

/** What the slicer gets for the first `count` slots, or nothing with one filament. */
export function flushRequest(flush: FlushSettings, colors: string[], count: number): { volumes: number[]; multiplier: number } | undefined {
  if (count < 2) return undefined;
  const m = flushMatrix(flush, colors.slice(0, count));
  return { volumes: m.flat(), multiplier: flush.multiplier };
}
