import { useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, Color } from "three";
import type { MeshData } from "../api";
import type { ObjectPaint } from "../paint";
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
    const pos = new Float32Array(tris.length * 9);
    const col = new Float32Array(tris.length * 9);
    // The part's own normals, so the paint is lit like the surface under it.
    const nor = new Int8Array(tris.length * 12);
    let i = 0;
    for (const [t, c] of tris) {
      if (t >= n) continue;
      for (let k = 0; k < 3; k++) {
        const at = mesh.indices[t * 3 + k]!;
        const v = at * 3;
        if (mesh.normals) nor.set(mesh.normals.subarray(at * 4, at * 4 + 4), i * 4);
        pos.set([mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!], i * 3);
        col.set([c.r, c.g, c.b], i * 3);
        i++;
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos.subarray(0, i * 3), 3));
    g.setAttribute("color", new BufferAttribute(col.subarray(0, i * 3), 3));
    if (mesh.normals) g.setAttribute("normal", new BufferAttribute(nor.subarray(0, i * 4), 4, true));
    else g.computeVertexNormals();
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
