import { useCallback, useEffect, useRef } from "react";
import { api } from "../api";
import { orientMatrix, placementMatrix, volumeMatrix } from "../geometry";
import type { Mat4 } from "../math3d";
import { meshCache } from "../meshCache";
import type { V3 } from "../paint";
import { topologyIfReady, topologyOf } from "../painting/topology";
import type { ObjectVolume, PlateObject } from "../state";
import { featureAt, type Feature } from "./features";

/** Where the pointer is on a part. */
export interface Look {
  object: PlateObject;
  /** The attached part it is on; null on the object's own mesh. */
  part: number | null;
  /** Triangle of its whole mesh; null while only the light copy is there. */
  tri: number | null;
  at: V3;
  /** How near, in mm, an edge or a corner has to be. */
  reach: number;
}

/** Where an object's own mesh stands on the plate. */
export const standing = (o: PlateObject): Mat4 => placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint);

/** Reads what is under the pointer on these parts: at once (a plain point until the part is worked out), or as soon as it is known. */
export function useLook(objects: PlateObject[] | null) {
  const matrices = useRef(new WeakMap<PlateObject, Map<number, Mat4>>());
  useEffect(() => {
    // Ready by the time the pointer gets to the part. An attached part can be here as its light copy only.
    for (const o of objects ?? [])
      for (const id of [o.id, ...(o.volumes ?? []).filter((v) => v.kind === "part").map((v) => v.id)]) {
        const mesh = meshCache.get(id);
        if (mesh) void topologyOf(mesh);
        else if (id !== o.id)
          void Promise.resolve(api.mesh(id))
            .then((whole) => whole && meshCache.set(id, whole))
            .catch(() => {});
      }
  }, [objects]);

  const solidOf = useCallback(({ object: o, part, tri }: Look) => {
    const volume: ObjectVolume | undefined = part === null ? undefined : o.volumes?.find((v) => v.id === part);
    const id = part ?? o.id;
    const mesh = tri === null ? undefined : meshCache.get(id);
    if (!mesh || (part !== null && !volume)) return null;
    let known = matrices.current.get(o);
    if (!known) matrices.current.set(o, (known = new Map()));
    let matrix = known.get(id);
    if (!matrix) known.set(id, (matrix = volume ? volumeMatrix(o, volume) : standing(o)));
    return { mesh, matrix };
  }, []);

  const now = useCallback(
    (look: Look): Feature => {
      const solid = solidOf(look);
      const topology = solid && topologyIfReady(solid.mesh);
      return topology ? featureAt({ ...solid, topology }, look.tri!, look.at, look.reach) : { kind: "point", at: look.at };
    },
    [solidOf],
  );
  const soon = useCallback(
    async (look: Look): Promise<Feature> => {
      const solid = solidOf(look);
      return solid ? featureAt({ ...solid, topology: await topologyOf(solid.mesh) }, look.tri!, look.at, look.reach) : { kind: "point", at: look.at };
    },
    [solidOf],
  );
  return { now, soon };
}

/** Whether two looks found the same thing, so nothing has to be drawn again. */
export const sameFeature = (a: Feature | null, b: Feature | null) => a === b || (a?.kind === "plane" && b?.kind === "plane" && a.skin === b.skin);
