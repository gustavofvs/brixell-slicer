import type { MeshData } from "./api";

/** What the paint brush does: support on or off, seam on or off, or a filament slot (from 1). */
export type PaintMode = "supportEnforce" | "supportBlock" | "seamEnforce" | "seamBlock" | { color: number };

/** Painted triangles of a part, by index into its mesh. */
export interface ObjectPaint {
  supportEnforce: number[];
  supportBlock: number[];
  seamEnforce: number[];
  seamBlock: number[];
  /** (triangle, filament slot from 1). */
  colors: [number, number][];
}

export const EMPTY_PAINT: ObjectPaint = { supportEnforce: [], supportBlock: [], seamEnforce: [], seamBlock: [], colors: [] };

export function isEmptyPaint(p: ObjectPaint | undefined): boolean {
  return (
    !p || (p.supportEnforce.length === 0 && p.supportBlock.length === 0 && p.seamEnforce.length === 0 && p.seamBlock.length === 0 && p.colors.length === 0)
  );
}

const centroidCache = new WeakMap<MeshData, Float32Array>();

/** Center of every triangle, in the model's own coordinates. */
export function centroids(mesh: MeshData): Float32Array {
  const cached = centroidCache.get(mesh);
  if (cached) return cached;
  const { positions, indices } = mesh;
  const n = indices.length / 3;
  const out = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]! * 3;
      x += positions[v]!;
      y += positions[v + 1]!;
      z += positions[v + 2]!;
    }
    out[t * 3] = x / 3;
    out[t * 3 + 1] = y / 3;
    out[t * 3 + 2] = z / 3;
  }
  centroidCache.set(mesh, out);
  return out;
}

/** Triangles whose center is within `radius` of `p` (model coordinates), plus the one hit. `near` is that list when the caller already has it. */
export function underBrush(centers: Float32Array, p: [number, number, number], radius: number, hit?: number, near?: number[] | null): number[] {
  const out: number[] = hit !== undefined ? [hit] : [];
  if (near) {
    for (const t of near) if (t !== hit) out.push(t);
    return out;
  }
  const r2 = radius * radius;
  for (let t = 0; t * 3 < centers.length; t++) {
    const dx = centers[t * 3]! - p[0];
    const dy = centers[t * 3 + 1]! - p[1];
    const dz = centers[t * 3 + 2]! - p[2];
    if (dx * dx + dy * dy + dz * dz <= r2 && t !== hit) out.push(t);
  }
  return out;
}

/** Paint after a stroke: `erase` takes the mode's paint off those triangles instead. Support on/off and seam on/off exclude each other. */
export function applyStroke(paint: ObjectPaint, mode: PaintMode, tris: number[], erase: boolean): ObjectPaint {
  if (tris.length === 0) return paint;
  const hit = new Set(tris);
  const without = (list: number[]) => list.filter((t) => !hit.has(t));
  const withAll = (list: number[]) => [...without(list), ...hit].sort((a, b) => a - b);
  if (typeof mode === "object") {
    const kept = paint.colors.filter(([t]) => !hit.has(t));
    const colors = erase ? kept : [...kept, ...[...hit].map((t) => [t, mode.color] as [number, number])].sort((a, b) => a[0] - b[0]);
    return { ...paint, colors };
  }
  const other: Record<string, keyof ObjectPaint> = {
    supportEnforce: "supportBlock",
    supportBlock: "supportEnforce",
    seamEnforce: "seamBlock",
    seamBlock: "seamEnforce",
  };
  const opposite = other[mode] as "supportEnforce" | "supportBlock" | "seamEnforce" | "seamBlock";
  if (erase) return { ...paint, [mode]: without(paint[mode]) };
  return { ...paint, [mode]: withAll(paint[mode]), [opposite]: without(paint[opposite]) };
}
