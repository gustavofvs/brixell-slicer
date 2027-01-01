import { useMemo, useState, useSyncExternalStore } from "react";
import { bodiesOf } from "../cut/useCut";
import { meshCache } from "../meshCache";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import { cornersOf, EAR_RADIUS, earAt, earsOnPlate, footOf, REACH, snapToEdge, type BrimEar } from "./ears";

export interface EarsTool {
  object: PlateObject;
  /** On the plate: x, y, radius. */
  ears: [number, number, number][];
  radius: number;
  /** Sharp corners of the part, where the automatic ones go. */
  corners: number;
  /** Where a click would put one now. */
  ghost: [number, number, number] | null;
  /** The one a click would take away now, by its place in `ears`. */
  leaving: number | null;
  setRadius: (r: number) => void;
  /** Pointer over the part (`onPart`) or the plate around it. */
  hover: (at: [number, number] | null, onPart: boolean) => void;
  click: (at: [number, number], onPart: boolean) => void;
  toCorners: () => void;
  clear: () => void;
}

type Spot = { add: [number, number] } | { take: number } | null;

/** The brim ears tool (E) on one part; null while it is away. */
export function useEars(object: PlateObject | undefined): EarsTool | null {
  const { dispatch } = useSlicer();
  const [start, setStart] = useState(EAR_RADIUS.start);
  const [over, setOver] = useState<{ part: PlateObject; spot: Spot } | null>(null);
  const meshes = useSyncExternalStore(meshCache.subscribe, () => (object ? meshCache.getLight(object.id) : undefined));
  const foot = useMemo(() => (object && meshes ? footOf(bodiesOf(object)) : null), [object, meshes]);
  const corners = useMemo(() => (foot ? cornersOf(foot) : []), [foot]);

  return useMemo(() => {
    if (!object || !foot) return null;
    // Ears of a side that is up stay in the part, for when it stands on that side again.
    const here = (object.brimEars ?? []).filter((e) => earsOnPlate({ ...object, brimEars: [e] }).length > 0);
    const away = (object.brimEars ?? []).filter((e) => !here.includes(e));
    const ears = earsOnPlate({ ...object, brimEars: here });
    const radius = here[0]?.r ?? start;
    const save = (next: BrimEar[]) => {
      const all = [...away, ...next];
      dispatch({ type: "setObjectExtras", id: object.id, extras: { brimEars: all.length > 0 ? all : undefined } });
    };
    const spotAt = (at: [number, number], onPart: boolean): Spot => {
      const under = (x: number, y: number, by: (r: number) => number) => ears.findIndex((e) => Math.hypot(e[0] - x, e[1] - y) < by(e[2]));
      const taken = onPart ? -1 : under(at[0], at[1], (r) => r);
      if (taken >= 0) return { take: taken };
      const edge = snapToEdge(foot, corners, at);
      if (!edge || (!onPart && edge.far > REACH)) return null;
      const same = under(edge.at[0], edge.at[1], () => 1);
      return same >= 0 ? { take: same } : { add: edge.at };
    };
    // What is under the pointer may be gone once the part changes.
    const spot = over?.part === object ? over.spot : null;
    return {
      object,
      ears,
      radius,
      corners: corners.length,
      ghost: spot && "add" in spot ? [...spot.add, radius] : null,
      leaving: spot && "take" in spot ? spot.take : null,
      setRadius: (r) => {
        setStart(r);
        if (here.length > 0) save(here.map((e) => ({ ...e, r })));
      },
      hover: (at, onPart) => setOver(at ? { part: object, spot: spotAt(at, onPart) } : null),
      click: (at, onPart) => {
        const to = spotAt(at, onPart);
        if (!to) return;
        save("take" in to ? here.filter((_, i) => i !== to.take) : [...here, earAt(object, to.add, radius)]);
      },
      toCorners: () => save(corners.map((c) => earAt(object, c, radius))),
      clear: () => save([]),
    };
  }, [object, foot, corners, over, start, dispatch]);
}
