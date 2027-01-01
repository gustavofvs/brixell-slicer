import { Matrix4, Mesh, type BufferGeometry, type Intersection } from "three";
import type { MeshData } from "../api";
import { volumeMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";
import { createBvhRaycast } from "./bvh";
import { meshGeometry } from "./meshGeometry";

const shapes = new WeakMap<MeshData, { geometry: BufferGeometry; raycast: Mesh["raycast"] }>();
const probe = new Mesh();
probe.matrixAutoUpdate = false;

/** A part's raycast that also feels the parts attached to it, so a click on any of them is a click on the whole. Those hits have no face: they aren't the part's own surface. */
export function withAttached(own: Mesh["raycast"], object: PlateObject): Mesh["raycast"] {
  const parts = (object.volumes ?? []).filter((v) => v.kind === "part");
  if (parts.length === 0) return own;
  const placed = parts.map((v) => ({ id: v.id, matrix: new Matrix4().fromArray(volumeMatrix(object, v).elements) }));
  return function attachedRaycast(this: Mesh, raycaster, intersects) {
    own.call(this, raycaster, intersects);
    const hits: Intersection[] = [];
    for (const { id, matrix } of placed) {
      const data = meshCache.getAny(id);
      if (!data) continue;
      let shape = shapes.get(data);
      if (!shape) {
        const geometry = meshGeometry(data);
        shapes.set(data, (shape = { geometry, raycast: createBvhRaycast(geometry) }));
      }
      probe.geometry = shape.geometry;
      probe.matrixWorld.copy(matrix);
      shape.raycast.call(probe, raycaster, hits);
    }
    const near = hits.sort((a, b) => a.distance - b.distance)[0];
    if (near) intersects.push({ distance: near.distance, point: near.point, object: this });
  };
}
