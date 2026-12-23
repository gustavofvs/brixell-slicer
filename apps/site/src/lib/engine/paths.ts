/** The tool paths of a print, ready for the graphics card. */
export interface Paths {
  /** Where the print is, in mm: lowest corner, and the size of one step of the positions below. */
  origin: [number, number, number];
  step: [number, number, number];
  /** Height of each layer, and moves up to its end. */
  heights: Float32Array;
  ends: Uint32Array;
  /** Per move: x1, y1, x2, y2, z of its middle, width and height in µm, and kind + 256 × filament. */
  beads: Uint16Array;
}
export const BEAD = 8;
/** `Feature::Travel` in crates/core/src/gcode.rs. */
export const KINDS = { outerWall: 0, innerWall: 1, overhangWall: 2, sparseInfill: 3, solidInfill: 4, topSurface: 5, bottomSurface: 6, bridge: 7, gapFill: 8, skirtBrim: 9, support: 10, supportInterface: 11, primeTower: 12, ironing: 13, travel: 14 } as const;

/** Reads the start of what `pack_toolpaths` (crates/core/src/preview.rs) writes, and drops the moves that lay no plastic. */
export function decodePaths(data: Uint8Array): Paths {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const layers = view.getUint32(0, true);
  const moves = view.getUint32(4, true);
  const f = (at: number) => view.getFloat32(at, true);
  const all = new Uint16Array(data.slice(32 + layers * 12, 32 + layers * 12 + moves * BEAD * 2).buffer);
  const heights = new Float32Array(layers);
  const ends = new Uint32Array(layers);
  const beads = new Uint16Array(all.length);
  let kept = 0;
  let move = 0;
  for (let l = 0; l < layers; l++) {
    heights[l] = f(32 + l * 12);
    const end = view.getUint32(36 + l * 12, true);
    for (; move < end; move++) {
      if ((all[move * BEAD + 7]! & 255) === KINDS.travel) continue;
      beads.set(all.subarray(move * BEAD, (move + 1) * BEAD), kept * BEAD);
      kept++;
    }
    ends[l] = kept;
  }
  return { origin: [f(8), f(12), f(16)], step: [f(20), f(24), f(28)], heights, ends, beads: beads.slice(0, kept * BEAD) };
}

/*
 * The small file of a print sliced beforehand (scripts/slice-brix.mjs): the same numbers, column by
 * column and each as the difference from the one before, which gzip shrinks far better.
 */
export function packSmall({ origin, step, heights, ends, beads }: Paths): Uint8Array {
  const moves = beads.length / BEAD;
  const out = new Uint8Array(32 + heights.length * 8 + beads.length * 2);
  const view = new DataView(out.buffer);
  view.setUint32(0, heights.length, true);
  view.setUint32(4, moves, true);
  [...origin, ...step].forEach((v, i) => view.setFloat32(8 + i * 4, v, true));
  heights.forEach((v, i) => view.setFloat32(32 + i * 4, v, true));
  ends.forEach((v, i) => view.setUint32(32 + (heights.length + i) * 4, v, true));
  const at = 32 + heights.length * 8;
  for (let c = 0; c < BEAD; c++)
    for (let i = 0; i < moves; i++) {
      // A line starts where the last one ended, and ends near its own start.
      const before = c === 0 || c === 1 ? (i ? beads[(i - 1) * BEAD + c + 2]! : 0) : c === 2 || c === 3 ? beads[i * BEAD + c - 2]! : i ? beads[(i - 1) * BEAD + c]! : 0;
      const d = (beads[i * BEAD + c]! - before) & 0xffff;
      out[at + (c * moves + i) * 2] = d & 255;
      out[at + (c * moves + i) * 2 + 1] = d >> 8;
    }
  return out;
}

export function unpackSmall(data: Uint8Array): Paths {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const layers = view.getUint32(0, true);
  const moves = view.getUint32(4, true);
  const f = (i: number) => view.getFloat32(8 + i * 4, true);
  const beads = new Uint16Array(moves * BEAD);
  const at = 32 + layers * 8;
  // Column by column, starts (0, 1) and ends (2, 3) lean on each other, so by move.
  for (let i = 0; i < moves; i++)
    for (let c = 0; c < BEAD; c++) {
      const before = c === 0 || c === 1 ? (i ? beads[(i - 1) * BEAD + c + 2]! : 0) : c === 2 || c === 3 ? beads[i * BEAD + c - 2]! : i ? beads[(i - 1) * BEAD + c]! : 0;
      beads[i * BEAD + c] = before + view.getUint16(at + (c * moves + i) * 2, true);
    }
  return {
    origin: [f(0), f(1), f(2)],
    step: [f(3), f(4), f(5)],
    heights: Float32Array.from({ length: layers }, (_, i) => view.getFloat32(32 + i * 4, true)),
    ends: Uint32Array.from({ length: layers }, (_, i) => view.getUint32(32 + (layers + i) * 4, true)),
    beads,
  };
}
