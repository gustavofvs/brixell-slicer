import type { LayerPaths } from "./types";

/** A layer of `n` moves with nothing in them, for the tests. */
export function emptyLayer(n: number): LayerPaths {
  return {
    z: 0.2,
    start: 0,
    beads: new Uint16Array(n * 8),
    features: new Uint8Array(n),
    lines: new Uint32Array(n),
    seconds: new Float32Array(n),
    travelSeconds: 0,
    speeds: new Uint16Array(n),
    fans: new Uint16Array(n),
    temps: new Uint16Array(n),
    flows: new Uint16Array(n),
  };
}
