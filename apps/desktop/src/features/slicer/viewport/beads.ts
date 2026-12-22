import { FEATURES, type LayerPaths, type PreviewPaths } from "../types";

/** 16-bit numbers per move in `PreviewPaths.beads`. */
export const BEAD = 8;
/** Layers under the top one still drawn whole while moving: sparse infill lets the eye reach a few mm down. */
export const OPEN_LAYERS = 40;

/** Lines that end up buried inside the part. */
const BURIED = new Set(["innerWall", "sparseInfill", "solidInfill", "gapFill"].map((f) => FEATURES.indexOf(f as (typeof FEATURES)[number])));
const OUTER_WALL = FEATURES.indexOf("outerWall");

/** Bends smaller than this (mm) are straightened while moving. */
const STRAIGHT = 0.08;
/** Moves joined into one at most; keeps the check below short. */
const JOIN = 12;

/** The moves worth drawing while the camera or the layer slider moves. */
export interface LightMoves {
  beads: Uint16Array;
  /** Index among all moves of each kept one (the first of the joined ones). */
  source: Uint32Array;
  /** Kept moves up to the end of each layer. */
  ends: Uint32Array;
}

/**
 * Leaves out what cannot be seen from outside and joins the tiny moves of a
 * detailed wall that run nearly straight. When the outer walls are
 * hidden, the inside is what the user is looking at, so everything stays.
 */
export function lightMoves(paths: PreviewPaths, hidden: ReadonlySet<string>): LightMoves {
  const closed = !hidden.has(`f${OUTER_WALL}`);
  const keep = new Uint8Array(256);
  for (let f = 0; f < keep.length; f++) keep[f] = hidden.has(`f${f}`) || (closed && BURIED.has(f)) ? 0 : 1;

  const { features, layers, step } = paths;
  let count = 0;
  for (let i = 0; i < features.length; i++) count += keep[features[i]!]!;
  let beads = new Uint16Array(count * BEAD);
  let source = new Uint32Array(count);
  const ends = new Uint32Array(layers.length);
  // A bead is four 32-bit words: start, end, z and width, height and kind.
  const from = new Uint32Array(paths.beads.buffer, paths.beads.byteOffset, paths.beads.length / 2);
  const to = new Uint32Array(beads.buffer);
  const x = (point: number) => (point & 0xffff) * step[0];
  const y = (point: number) => (point >>> 16) * step[1];

  // Points passed by the bead being written, all close to its straight line.
  const passed = new Uint32Array(JOIN);
  let joined = 0;
  /** Whether the bead that starts at `a` can go straight to `b` past all of `passed`. */
  const straight = (a: number, b: number): boolean => {
    const ax = x(a);
    const ay = y(a);
    const dx = x(b) - ax;
    const dy = y(b) - ay;
    const len2 = dx * dx + dy * dy;
    for (let k = 0; k < joined; k++) {
      const px = x(passed[k]!) - ax;
      const py = y(passed[k]!) - ay;
      const cross = px * dy - py * dx;
      const along = px * dx + py * dy;
      if (cross * cross > STRAIGHT * STRAIGHT * len2 || along < 0 || along > len2) return false;
    }
    return true;
  };

  let n = 0;
  layers.forEach((layer, l) => {
    const end = layer.start + layer.features.length;
    let previous = -2;
    for (let i = layer.start; i < end; i++) {
      if (!keep[features[i]!]) continue;
      const w = i * 4;
      const last = (n - 1) * 4;
      if (previous === i - 1 && joined < JOIN && from[w] === to[last + 1] && from[w + 2] === to[last + 2] && from[w + 3] === to[last + 3]) {
        passed[joined++] = from[w]!;
        if (straight(to[last]!, from[w + 1]!)) {
          to[last + 1] = from[w + 1]!;
          previous = i;
          continue;
        }
      }
      to[n * 4] = from[w]!;
      to[n * 4 + 1] = from[w + 1]!;
      to[n * 4 + 2] = from[w + 2]!;
      to[n * 4 + 3] = from[w + 3]!;
      source[n++] = i;
      previous = i;
      joined = 0;
    }
    ends[l] = n;
  });
  beads = beads.slice(0, n * BEAD);
  source = source.slice(0, n);
  return { beads, source, ends };
}

/** The end of move `i` of all, in mm. */
export function moveEnd(paths: PreviewPaths, i: number): [number, number] {
  const { beads, origin, step } = paths;
  return [origin[0] + beads[i * BEAD + 2]! * step[0], origin[1] + beads[i * BEAD + 3]! * step[1]];
}

/** Line types and slots that appear in the print. */
export function usedKinds(layers: LayerPaths[]): { present: Set<number>; tools: Set<number> } {
  const seen = new Uint8Array(65536);
  for (const { beads } of layers) for (let i = BEAD - 1; i < beads.length; i += BEAD) seen[beads[i]!] = 1;
  const present = new Set<number>();
  const tools = new Set<number>();
  seen.forEach((used, kind) => {
    if (!used) return;
    present.add(kind & 255);
    tools.add(kind >> 8);
  });
  return { present, tools };
}
