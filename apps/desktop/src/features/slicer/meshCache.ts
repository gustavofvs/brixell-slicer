import type { MeshData } from "./api";

type EvictListener = (positions: Float32Array) => void;
type ChangeListener = () => void;

/** Parts with more triangles also have a light copy (`DISPLAY_LOD_THRESHOLD` in Rust). */
export const DENSE_TRIANGLES = 150_000;

/**
 * Mesh data for the 3D view, by model id. Kept out of React state (it can be large).
 * Refcounts `positions` buffers across full and LOD maps so GPU geometries are disposed
 * strictly when no map entry references them anymore.
 */
const meshes = new Map<number, MeshData>();
const lodMeshes = new Map<number, MeshData>();
const refCounts = new Map<Float32Array, number>();
const evictListeners = new Set<EvictListener>();
const changeListeners = new Set<ChangeListener>();

function retain(positions: Float32Array) {
  refCounts.set(positions, (refCounts.get(positions) ?? 0) + 1);
}

function release(positions: Float32Array) {
  const next = (refCounts.get(positions) ?? 1) - 1;
  if (next <= 0) {
    refCounts.delete(positions);
    for (const cb of evictListeners) cb(positions);
  } else {
    refCounts.set(positions, next);
  }
}

function notifyChange() {
  for (const cb of changeListeners) cb();
}

export const meshCache = {
  get: (id: number) => meshes.get(id),
  getLod: (id: number) => lodMeshes.get(id),
  getAny: (id: number) => meshes.get(id) ?? lodMeshes.get(id),
  /** The light copy of a dense part when there is one: enough for picking and estimates. */
  getLight: (id: number) => lodMeshes.get(id) ?? meshes.get(id),
  has: (id: number) => meshes.has(id) || lodMeshes.has(id),
  hasFull: (id: number) => meshes.has(id),

  set: (id: number, data: MeshData) => {
    const prev = meshes.get(id);
    if (prev?.positions !== data.positions) {
      retain(data.positions);
      meshes.set(id, data);
      if (prev) release(prev.positions);
    } else {
      meshes.set(id, data);
    }
    notifyChange();
  },

  /** Gives a copy of a part the meshes of the original. */
  share: (from: number, to: number) => {
    const full = meshes.get(from);
    const lod = lodMeshes.get(from);
    if (full) meshCache.set(to, full);
    if (lod) meshCache.setLod(to, lod);
    return Boolean(full ?? lod);
  },

  setLod: (id: number, data: MeshData) => {
    const prev = lodMeshes.get(id);
    if (prev?.positions !== data.positions) {
      retain(data.positions);
      lodMeshes.set(id, data);
      if (prev) release(prev.positions);
    } else {
      lodMeshes.set(id, data);
    }
    notifyChange();
  },

  delete: (id: number) => {
    let changed = false;
    const prev = meshes.get(id);
    if (prev) {
      meshes.delete(id);
      release(prev.positions);
      changed = true;
    }
    const prevLod = lodMeshes.get(id);
    if (prevLod) {
      lodMeshes.delete(id);
      release(prevLod.positions);
      changed = true;
    }
    if (changed) notifyChange();
  },

  evictExcept: (keepIds: ReadonlySet<number>) => {
    let changed = false;
    for (const [id, data] of [...meshes.entries()]) {
      if (!keepIds.has(id)) {
        meshes.delete(id);
        release(data.positions);
        changed = true;
      }
    }
    for (const [id, data] of [...lodMeshes.entries()]) {
      if (!keepIds.has(id)) {
        lodMeshes.delete(id);
        release(data.positions);
        changed = true;
      }
    }
    if (changed) notifyChange();
  },

  clear: () => {
    if (meshes.size === 0 && lodMeshes.size === 0) return;
    const toRelease = [...meshes.values(), ...lodMeshes.values()].map((d) => d.positions);
    meshes.clear();
    lodMeshes.clear();
    for (const pos of toRelease) release(pos);
    notifyChange();
  },

  onEvict: (cb: EvictListener) => {
    evictListeners.add(cb);
    return () => {
      evictListeners.delete(cb);
    };
  },

  subscribe: (cb: ChangeListener) => {
    changeListeners.add(cb);
    return () => {
      changeListeners.delete(cb);
    };
  },
};
