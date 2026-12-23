export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Which end of the target the card lines up with, to keep the plate in sight. */
export type Align = "start" | "center" | "end";

type Side = "right" | "left" | "bottom" | "top";

const GAP = 18;
const EDGE = 14;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));

/**
 * Where Brix's card goes: beside what he shows, on the first side it fits, and never
 * over it. `head` is the room Brix takes above the card. Without a target, or when no
 * side has room, it rests at the bottom, against the left of `rest`.
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, screen: { width: number; height: number }, head: number, rest: Box, align: Align = "center"): { x: number; y: number } {
  const minY = EDGE + head;
  const maxY = screen.height - EDGE - card.height;
  const maxX = screen.width - EDGE - card.width;
  if (target) {
    const right = target.left + target.width;
    const bottom = target.top + target.height;
    const fits: Record<Side, boolean> = {
      right: right + GAP + card.width + EDGE <= screen.width,
      left: target.left - GAP - card.width >= EDGE,
      bottom: bottom + GAP + head + card.height + EDGE <= screen.height,
      top: target.top - GAP - card.height - head >= EDGE,
    };
    const side = (["right", "left", "bottom", "top"] as const).find((s) => fits[s]);
    const midX = clamp(target.left + target.width / 2 - card.width / 2, EDGE, maxX);
    // Level with the target, counting Brix as part of the card.
    const levelY = {
      start: target.top + head,
      center: target.top + target.height / 2 - (card.height - head) / 2,
      end: bottom - card.height,
    }[align];
    const midY = clamp(levelY, minY, maxY);
    if (side === "right") return { x: right + GAP, y: midY };
    if (side === "left") return { x: target.left - GAP - card.width, y: midY };
    if (side === "bottom") return { x: midX, y: bottom + GAP + head };
    if (side === "top") return { x: midX, y: target.top - GAP - card.height };
  }
  return {
    x: clamp(rest.left + GAP, EDGE, maxX),
    y: clamp(rest.top + rest.height - card.height - 64, minY, maxY),
  };
}
