import { useSyncExternalStore } from "react";
import type { BufferGeometry } from "three";
import type { V3 } from "../paint";

/** Paint shown on parts before it is saved, already in its colours. */
export interface LivePaint {
  /** The part being painted and the copies painted along with it. */
  ids: ReadonlySet<number>;
  geometry: BufferGeometry;
}

interface Live {
  stroke: LivePaint | null;
  /** What a click would paint. */
  hover: LivePaint | null;
  /** Where the brush is. */
  cursor: { id: number; at: V3; radius: number; color: string } | null;
}

/**
 * The stroke in progress, kept out of React state: it changes with every move of the mouse and
 * only the parts on the plate have to be drawn again, not the whole window.
 */
let live: Live = { stroke: null, hover: null, cursor: null };
const listeners = new Set<() => void>();

export function setLive(patch: Partial<Live>) {
  const next = { ...live, ...patch };
  if (next.stroke === live.stroke && next.hover === live.hover && next.cursor === live.cursor) return;
  for (const key of ["stroke", "hover"] as const) if (live[key] && live[key].geometry !== next[key]?.geometry) live[key].geometry.dispose();
  live = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The live paint of one part; the same value while nothing about it changes. */
export function useLivePaint(id: number) {
  const stroke = useSyncExternalStore(subscribe, () => (live.stroke?.ids.has(id) ? live.stroke : null));
  const hover = useSyncExternalStore(subscribe, () => (live.hover?.ids.has(id) ? live.hover : null));
  const cursor = useSyncExternalStore(subscribe, () => (live.cursor?.id === id ? live.cursor : null));
  return { stroke, hover, cursor };
}
