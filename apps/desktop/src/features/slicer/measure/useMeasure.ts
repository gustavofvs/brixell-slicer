import { useMemo, useState } from "react";
import type { PlateObject } from "../state";
import type { Feature } from "./features";
import { addFeature } from "./measure";
import { sameFeature, useLook, type Look } from "./useLook";

export interface MeasureTool {
  /** What was clicked, at most two. */
  picked: Feature[];
  /** What a click would pick now. */
  over: Feature | null;
  hover: (look: Look | null) => void;
  click: (look: Look) => void;
  clear: () => void;
}

/** The measure tool (U) over these parts; null while it is away. */
export function useMeasure(objects: PlateObject[] | null): MeasureTool | null {
  // Measures are of the parts as they were: once one changes, they start over.
  const [saved, setSaved] = useState<{ of: PlateObject[] | null; picked: Feature[] }>({ of: null, picked: [] });
  const [over, setOver] = useState<Feature | null>(null);
  const { now, soon } = useLook(objects);

  return useMemo(() => {
    if (!objects) return null;
    return {
      picked: saved.of === objects ? saved.picked : [],
      over,
      hover: (look) => {
        const next = look && now(look);
        setOver((old) => (sameFeature(old, next) ? old : next));
      },
      click: (look) => void soon(look).then((f) => setSaved((s) => ({ of: objects, picked: addFeature(s.of === objects ? s.picked : [], f) }))),
      clear: () => setSaved({ of: null, picked: [] }),
    };
  }, [objects, saved, over, now, soon]);
}
