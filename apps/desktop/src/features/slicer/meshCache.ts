import type { MeshData } from "./api";

/** Mesh data for the 3D view, by model id. Kept out of React state (it can be large). */
const meshes = new Map<number, MeshData>();

export const meshCache = {
  get: (id: number) => meshes.get(id),
  set: (id: number, data: MeshData) => meshes.set(id, data),
  delete: (id: number) => meshes.delete(id),
};
