/** Filament changes of a sliced plate: which one the preview is at, and what "change colour less" did. */

import type { GcodeSummary, PreviewPaths } from "./types";
import { BEAD } from "./viewport/beads";

/** Move numbers (over the whole print) that start with another filament than the one before. */
export function changeMoves({ beads }: Pick<PreviewPaths, "beads">): Uint32Array {
  const at: number[] = [];
  let tool = -1;
  for (let i = BEAD - 1, move = 0; i < beads.length; i += BEAD, move++) {
    const now = beads[i]! >> 8;
    if (now !== tool && tool >= 0) at.push(move);
    tool = now;
  }
  return Uint32Array.from(at);
}

/** How many of the sorted `moves` are at `move` or before it. */
export function changesUntil(moves: Uint32Array, move: number): number {
  let lo = 0;
  let hi = moves.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (moves[mid]! <= move) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Filaments the print really uses. */
export function filamentsUsed(summary: Pick<GcodeSummary, "gramsPerFilament">): number {
  return summary.gramsPerFilament.filter((g) => g > 0).length;
}

/** Why parts of different colours did not grow in blocks (words of the engine, sequence.rs). */
export const BLOCK_REASONS = ["single", "near", "painted", "supports", "raft", "timelapse", "height changes", "one color"] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export function blockReason(word: string | undefined): BlockReason | null {
  return BLOCK_REASONS.find((r) => r === word) ?? null;
}
