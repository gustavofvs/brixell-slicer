import { useMemo, useState } from "react";
import { bedOf, volumeMatrix } from "../geometry";
import { Mat4 } from "../math3d";
import type { Feature } from "../measure/features";
import { sameFeature, standing, useLook, type Look } from "../measure/useLook";
import { isEmptyPaint } from "../paint";
import { useSlicer } from "../SlicerContext";
import type { PlateObject } from "../state";
import { assembled, canMeet, detached, FIT, motionOf, movesAlone, type Fit, type Hold } from "./assemble";

export interface AssembleTool {
  /** What was clicked: first on the piece that moves, then on the one that stays. */
  one: Hold | null;
  two: Hold | null;
  over: Feature | null;
  fit: Fit;
  /** Both are faces or circles, which can turn to meet. */
  turns: boolean;
  /** Where the moving piece would go: its meshes, on the plate. */
  ghost: { id: number; matrix: Mat4 }[];
  /** The piece that moves has paint, settings or ears of its own, which an attached part can't keep. */
  loses: boolean;
  /** Parts attached to the objects of the plate. */
  parts: { object: number; id: number; name: string }[];
  /** Exploded view, 0 together. Only how the plate is drawn. */
  spread: number;
  setSpread: (by: number) => void;
  hover: (look: Look | null) => void;
  click: (look: Look) => void;
  change: (patch: Partial<Fit>) => void;
  clear: () => void;
  assemble: () => void;
  detach: (object: number, id: number) => void;
}

interface Draft {
  of: PlateObject[] | null;
  one: Hold | null;
  two: Hold | null;
  fit: Fit;
}
const EMPTY: Draft = { of: null, one: null, two: null, fit: FIT };

/** The assemble tool (Y) over the parts of the plate; null while it is away. */
export function useAssemble(on: boolean): AssembleTool | null {
  const { state, dispatch } = useSlicer();
  const objects = on ? state.objects : null;
  const [saved, setDraft] = useState<Draft>(EMPTY);
  const [over, setOver] = useState<Feature | null>(null);
  const [wanted, setSpread] = useState(0);
  // Nothing attached any more: nothing to spread.
  const spread = objects?.some((o) => o.volumes?.some((v) => v.kind === "part")) ? wanted : 0;
  const { now, soon } = useLook(objects);
  const machine = state.setup?.machine;
  // The view comes back together when the tool is put away.
  const [was, setWas] = useState(on);
  if (was !== on) {
    setWas(on);
    setSpread(0);
    setDraft(EMPTY);
  }

  return useMemo(() => {
    if (!objects || !machine) return null;
    // The places clicked are of the parts as they were.
    const { one, two, fit } = saved.of === objects ? saved : EMPTY;
    const put = (patch: Partial<Draft>) => setDraft((d) => ({ ...(d.of === objects ? d : EMPTY), ...patch, of: objects }));
    const mover = one && objects.find((o) => o.id === one.object);
    const faces = (h: Hold | null) => h?.feature.kind === "plane" || h?.feature.kind === "circle";
    const ghost: AssembleTool["ghost"] = [];
    if (one && two && mover) {
      const motion = motionOf(one.feature, two.feature, fit);
      const alone = movesAlone(one, two);
      const move = (id: number, matrix: Mat4) => ghost.push({ id, matrix: new Mat4([...motion.elements]).multiply(matrix) });
      if (!alone || one.part === null) move(mover.id, standing(mover));
      for (const v of mover.volumes ?? []) if (v.kind === "part" && (alone ? v.id === one.part : true)) move(v.id, volumeMatrix(mover, v));
    }
    const regroup = (next: PlateObject[], id: number) => {
      if (next !== objects) dispatch({ type: "regrouped", objects: next, id });
    };
    return {
      one,
      two,
      over,
      fit,
      turns: faces(one) && faces(two),
      ghost,
      loses: Boolean(
        one && two && !movesAlone(one, two) && mover && (!isEmptyPaint(mover.paint) || Object.keys(mover.settings ?? {}).length > 0 || mover.ranges?.length || mover.layerHeights?.length || mover.brimEars?.length),
      ),
      parts: objects.flatMap((o) => (o.volumes ?? []).filter((v) => v.kind === "part").map((v) => ({ object: o.id, id: v.id, name: v.name }))),
      spread,
      setSpread,
      hover: (look) => {
        const next = look && spread === 0 ? now(look) : null;
        setOver((old) => (sameFeature(old, next) ? old : next));
      },
      click: (look) => {
        // Spread apart, the parts aren't where they are.
        if (spread > 0) return;
        void soon(look).then((feature) => {
          const hold: Hold = { feature, object: look.object.id, part: look.part };
          setDraft((d) => {
            const first = d.of === objects ? d.one : null;
            // The third click starts over; a second one on the same piece changes the first.
            return first && !d.two && canMeet(first, hold) ? { ...d, two: hold } : { ...EMPTY, of: objects, one: hold };
          });
        });
      },
      change: (patch) => put({ fit: { ...fit, ...patch } }),
      clear: () => setDraft(EMPTY),
      assemble: () => one && two && regroup(assembled(objects, one, two, fit), two.object),
      detach: (object, id) => regroup(detached(objects, object, id, bedOf(machine), 5), id),
    };
  }, [objects, machine, saved, over, spread, now, soon, dispatch]);
}
