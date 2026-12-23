import type { MeshData } from "../api";
import { leaves, type PaintTree } from "../paint";

/** How a part stands: a 4×4 matrix, column after column. */
export interface Turn {
  elements: ArrayLike<number>;
}

/** The row of `orient` that gives a point's height, and what standing at `lift` adds. */
export function heightRow(orient: Turn, lift: number): { up: [number, number, number]; offset: number } {
  const e = orient.elements;
  return { up: [e[2]!, e[6]!, e[10]!], offset: e[14]! + lift };
}

/**
 * About how many times the printer changes filament for this painting: inside a layer once per
 * extra colour, and between layers when the next one does not have the colour in the nozzle.
 */
export function countSwaps(
  mesh: MeshData,
  { up, offset }: { up: readonly [number, number, number]; offset: number },
  layer: number,
  base: number,
  treeOf: (tri: number) => PaintTree,
): number {
  const { positions, indices } = mesh;
  const count = indices.length / 3;
  const heights = new Float32Array(positions.length / 3);
  let top = 0;
  for (let i = 0; i < heights.length; i++) {
    heights[i] = up[0] * positions[i * 3]! + up[1] * positions[i * 3 + 1]! + up[2] * positions[i * 3 + 2]! + offset;
    top = Math.max(top, heights[i]!);
  }
  // Per filament, +1 where a surface begins and -1 above its end.
  const spans = new Map<number, Int32Array>();
  const layers = Math.max(1, Math.ceil(top / layer - 1e-6));
  const add = (value: number, a: number, b: number, c: number) => {
    const slot = value || base;
    let s = spans.get(slot);
    if (!s) spans.set(slot, (s = new Int32Array(layers + 1)));
    // Layer i is cut through its middle, as the slicer does.
    const from = Math.max(0, Math.ceil(Math.min(a, b, c) / layer - 0.5));
    const to = Math.min(layers - 1, Math.floor(Math.max(a, b, c) / layer - 0.5));
    if (to < from) return;
    s[from]!++;
    s[to + 1]!--;
  };
  for (let t = 0; t < count; t++) {
    const tree = treeOf(t);
    const [a, b, c] = [heights[indices[t * 3]!]!, heights[indices[t * 3 + 1]!]!, heights[indices[t * 3 + 2]!]!];
    if (typeof tree === "number") add(tree, a, b, c);
    else for (const l of leaves(tree, true)) add(l.value, ...(l.corners.map(([u, v]) => a + (b - a) * u + (c - a) * v) as [number, number, number]));
  }
  if (spans.size < 2) return 0;
  const slots = [...spans];
  const running = slots.map(() => 0);
  let last: Set<number> | null = null;
  let swaps = 0;
  for (let i = 0; i < layers; i++) {
    const here = new Set<number>();
    slots.forEach(([slot, s], k) => {
      running[k]! += s[i]!;
      if (running[k]! > 0) here.add(slot);
    });
    if (here.size === 0) continue;
    swaps += here.size - 1;
    if (last && ![...here].some((s) => last!.has(s))) swaps++;
    last = here;
  }
  return swaps;
}
