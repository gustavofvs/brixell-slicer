import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { orientMatrix, placementMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import type { V3 } from "../paint";
import { topologyIfReady, topologyOf } from "../painting/topology";
import type { PlateObject } from "../state";
import { featureAt, type Feature, type Solid } from "./features";
import { addFeature } from "./measure";

/** Where the pointer is on a part. */
export interface Look {
  object: PlateObject;
  /** Triangle of its whole mesh; null on a part attached to it. */
  tri: number | null;
  at: V3;
  /** How near, in mm, an edge or a corner has to be. */
  reach: number;
}

export interface MeasureTool {
  /** What was clicked, at most two. */
  picked: Feature[];
  /** What a click would pick now. */
  over: Feature | null;
  hover: (look: Look | null) => void;
  click: (look: Look) => void;
  clear: () => void;
}

const same = (a: Feature | null, b: Feature | null) => a === b || (a?.kind === "plane" && b?.kind === "plane" && a.skin === b.skin);

/** The measure tool (U) over these parts; null while it is away. */
export function useMeasure(objects: PlateObject[] | null): MeasureTool | null {
  // Measures are of the parts as they were: once one changes, they start over.
  const [saved, setSaved] = useState<{ of: PlateObject[] | null; picked: Feature[] }>({ of: null, picked: [] });
  const [over, setOver] = useState<Feature | null>(null);
  const matrices = useRef(new WeakMap<PlateObject, Solid["matrix"]>());

  useEffect(() => {
    // Ready by the time the pointer gets to the part.
    for (const o of objects ?? []) {
      const mesh = meshCache.get(o.id);
      if (mesh) void topologyOf(mesh);
    }
  }, [objects]);

  const solidOf = useCallback((o: PlateObject): Omit<Solid, "topology"> | null => {
    const mesh = meshCache.get(o.id);
    if (!mesh) return null;
    let matrix = matrices.current.get(o);
    if (!matrix) matrices.current.set(o, (matrix = placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint)));
    return { mesh, matrix };
  }, []);

  return useMemo(() => {
    if (!objects) return null;
    const free = (look: Look): Feature => ({ kind: "point", at: look.at });
    const add = (f: Feature) => setSaved((s) => ({ of: objects, picked: addFeature(s.of === objects ? s.picked : [], f) }));
    return {
      picked: saved.of === objects ? saved.picked : [],
      over,
      hover: (look) => {
        const solid = look && look.tri !== null && solidOf(look.object);
        const topology = solid && topologyIfReady(solid.mesh);
        const next = topology && solid ? featureAt({ ...solid, topology }, look.tri!, look.at, look.reach) : look && free(look);
        setOver((old) => (same(old, next) ? old : next));
      },
      click: (look) => {
        const solid = look.tri !== null && solidOf(look.object);
        if (!solid) return add(free(look));
        void topologyOf(solid.mesh).then((topology) => add(featureAt({ ...solid, topology }, look.tri!, look.at, look.reach)));
      },
      clear: () => setSaved({ of: null, picked: [] }),
    };
  }, [objects, saved, over, solidOf]);
}
