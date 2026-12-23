import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color } from "three";
import type { MeshData } from "../api";
import { finePositions, type ObjectPaint, type PaintChannel } from "../paint";
import { PAINT_COLORS } from "./colors";

interface Props {
  mesh: MeshData;
  paint: ObjectPaint;
  slotColors: string[];
  /** Support and seam marks only show while the brush is out; colours always show. */
  marks: boolean;
}

/**
 * The painted triangles drawn again on top of the part, in their brush color.
 * Lives inside the part's own group, so it moves with the part.
 */
export function PaintOverlay({ mesh, paint, slotColors, marks }: Props) {
  const geometry = useMemo(() => {
    const tris: [number, Color][] = paint.colors.map(([t, slot]) => [t, new Color(slotColors[slot - 1] ?? "#cccccc")]);
    if (marks) {
      for (const key of ["supportEnforce", "supportBlock", "seamEnforce", "seamBlock"] as const) {
        const c = new Color(PAINT_COLORS[key]);
        for (const t of paint[key]) tris.push([t, c]);
      }
    }
    const n = mesh.indices.length / 3;
    // Pieces of triangles painted in part, each with its own colour.
    const channels: PaintChannel[] = marks ? ["color", "support", "seam"] : ["color"];
    const pieces = finePositions(mesh, paint, channels);
    const pieceColor = (channel: PaintChannel, value: number) =>
      channel === "color"
        ? new Color(slotColors[value - 1] ?? "#cccccc")
        : new Color(PAINT_COLORS[channel === "support" ? (value === 1 ? "supportEnforce" : "supportBlock") : value === 1 ? "seamEnforce" : "seamBlock"]);
    const total = tris.length + pieces.length;
    const pos = new Float32Array(total * 9);
    const col = new Float32Array(total * 9);
    // The part's own normals, so the paint is lit like the surface under it.
    const nor = new Int8Array(total * 12);
    let i = 0;
    for (const [t, c] of tris) {
      if (t >= n) continue;
      if (!mesh.normals) {
        const corner = (k: number) => {
          const v = mesh.indices[t * 3 + k]! * 3;
          return [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!] as [number, number, number];
        };
        const flat = flatNormal(corner(0), corner(1), corner(2));
        for (let k = 0; k < 3; k++) nor.set(flat, (i + k) * 4);
      }
      for (let k = 0; k < 3; k++) {
        const at = mesh.indices[t * 3 + k]!;
        const v = at * 3;
        if (mesh.normals) nor.set(mesh.normals.subarray(at * 4, at * 4 + 4), i * 4);
        pos.set([mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!], i * 3);
        col.set([c.r, c.g, c.b], i * 3);
        i++;
      }
    }
    for (const { pts, channel, value } of pieces) {
      const c = pieceColor(channel, value);
      // Flat: a piece lies inside one face.
      const packed = flatNormal(...pts);
      for (const q of pts) {
        nor.set(packed, i * 4);
        pos.set(q, i * 3);
        col.set([c.r, c.g, c.b], i * 3);
        i++;
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos.subarray(0, i * 3), 3));
    g.setAttribute("color", new BufferAttribute(col.subarray(0, i * 3), 3));
    g.setAttribute("normal", new BufferAttribute(nor.subarray(0, i * 4), 4, true));
    return g;
  }, [mesh, paint, slotColors, marks]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <mesh geometry={geometry} raycast={() => null} renderOrder={1}>
      {/* Pulled toward the camera a little, so the paint never flickers against the part. */}
      <meshStandardMaterial vertexColors roughness={0.7} metalness={0} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </mesh>
  );
}

type V3 = [number, number, number];

/** The face normal of abc, packed like the part's normals (±127 = ±1). */
function flatNormal(a: V3, b: V3, c: V3): number[] {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as V3;
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as V3;
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as V3;
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [Math.round((n[0] / len) * 127), Math.round((n[1] / len) * 127), Math.round((n[2] / len) * 127), 0];
}
