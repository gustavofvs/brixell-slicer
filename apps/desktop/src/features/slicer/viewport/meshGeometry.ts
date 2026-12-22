import { BufferAttribute, BufferGeometry } from "three";
import type { MeshData } from "../api";

/** A mesh from Rust as it goes to the graphics card: smooth where it curves, sharp at its edges. */
export function meshGeometry({ positions, indices, normals }: MeshData): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setIndex(new BufferAttribute(indices, 1));
  if (normals) g.setAttribute("normal", new BufferAttribute(normals, 4, true));
  else g.computeVertexNormals();
  return g;
}
