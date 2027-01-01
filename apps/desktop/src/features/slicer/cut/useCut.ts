import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Mat4 } from "../math3d";
import { orientMatrix, placementMatrix, volumeMatrix } from "../geometry";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";
import { isSolid } from "../volumes";
import {
  axesOf,
  faceOf,
  goodPlaces,
  grooveFits,
  grooveFor,
  isEmpty,
  LOOKS,
  MARGIN,
  misfitOf,
  reachOf,
  sectionOf,
  turnFrom,
  type Body,
  type Connector,
  type ConnectorKind,
  type ConnectorLook,
  type CutOptions,
  type CutPlane,
  type Face,
  type Groove,
  type Misfit,
  type Placing,
  type Section,
} from "./plane";

export type CutShape = "flat" | "dovetail";
export type Side = "upper" | "lower";
/** A connector on the face, with a name of its own to select it by. */
export type Pin = Connector & { id: number };

/** What the person set for one part. */
interface Draft {
  part: number;
  /** From the part's middle on the plate, so the plane follows a part that moves. */
  plane: CutPlane;
  shape: CutShape;
  keep: Record<Side, boolean>;
  place: Record<Side, Placing>;
  together: boolean;
  groove: Groove | null;
  joint: "none" | ConnectorKind;
  looks: Record<ConnectorKind, ConnectorLook>;
  pins: Pin[];
  /** How many were asked for without saying where: they go to the best places, wherever the plane is. */
  auto: number | null;
  picked: number[];
  /** Showing the cut face to click connectors on. */
  placing: boolean;
}

export interface CutTool {
  object: PlateObject;
  plane: CutPlane;
  /** How far the part reaches from the plane, in the plane's frame. */
  section: Section;
  misses: boolean;
  shape: CutShape;
  keep: Record<Side, boolean>;
  place: Record<Side, Placing>;
  together: boolean;
  groove: Groove;
  grooveOk: boolean;
  joint: "none" | ConnectorKind;
  /** What new connectors, and the picked ones, look like. */
  look: ConnectorLook;
  pins: Pin[];
  misfits: ReadonlyMap<number, Misfit>;
  picked: number[];
  placing: boolean;
  pinsOnUpper: boolean;
  ready: boolean;
  setPlane: (plane: CutPlane) => void;
  /** Moves the plane along its own Z to `up` mm from the part's lowest point on that side. */
  setDepth: (up: number) => void;
  change: (patch: Partial<Pick<Draft, "shape" | "together" | "placing">>) => void;
  setKeep: (side: Side, keep: boolean) => void;
  setPlace: (side: Side, how: Placing) => void;
  setGroove: (patch: Partial<Groove>) => void;
  setJoint: (kind: "none" | ConnectorKind) => void;
  /** Changes the picked connectors, or all of them when none is. */
  setLook: (patch: Partial<ConnectorLook>) => void;
  addPin: (x: number, y: number) => void;
  movePins: (to: { id: number; x: number; y: number }[]) => void;
  removePins: (ids: number[]) => void;
  pick: (ids: number[]) => void;
  /** Puts `count` connectors where they fit best, instead of the ones there. */
  spread: (count: number) => void;
  /** How many connectors were asked for when fewer than that fit. */
  asked: number | null;
  reset: () => void;
  options: () => CutOptions;
}

/** A plug can't stand on a half that lies on its cut face. */
const standOnUpper = ({ keep, place, together }: Draft) => keep.lower && place.lower === "onCut" && !(keep.upper && place.upper === "onCut") && !together;

const middleOf = (o: PlateObject): [number, number] => [
  o.placement.x + (o.footprint.minX + o.footprint.maxX) / 2,
  o.placement.y + (o.footprint.minY + o.footprint.maxY) / 2,
];

const fresh = (o: PlateObject): Draft => ({
  part: o.id,
  plane: { at: [0, 0, o.footprint.height / 2], turn: turnFrom([0, 0, 0]) },
  shape: "flat",
  keep: { upper: true, lower: true },
  place: { upper: "onCut", lower: "keep" },
  together: false,
  groove: null,
  joint: "none",
  looks: LOOKS,
  pins: [],
  auto: null,
  picked: [],
  placing: false,
});

let nextPin = 1;

/** The meshes of a part as they stand on the plate; the light copies of dense ones are enough to draw and check with. */
export function bodiesOf(o: PlateObject): Body[] {
  const mesh = meshCache.getLight(o.id);
  if (!mesh) return [];
  const bodies: Body[] = [{ ...mesh, matrix: placementMatrix(orientMatrix(o.report, o.placement), o.placement, o.footprint), hollow: false }];
  for (const v of o.volumes ?? []) {
    const m = isSolid(v) ? meshCache.getLight(v.id) : undefined;
    if (m) bodies.push({ ...m, matrix: new Mat4([...volumeMatrix(o, v).elements]), hollow: v.kind === "negative" });
  }
  return bodies;
}

/** The cut tool (C) on one part; null while it is away. */
export function useCut(object: PlateObject | undefined): CutTool | null {
  const [saved, setDraft] = useState<Draft | null>(null);
  const draft = useMemo(() => (object ? (saved?.part === object.id ? saved : fresh(object)) : null), [object, saved]);
  const meshes = useSyncExternalStore(meshCache.subscribe, () => (object ? meshCache.getLight(object.id) : undefined));

  // Meshes of the attached parts arrive with the part's own.
  const bodies = useMemo(() => (object && meshes ? bodiesOf(object) : []), [object, meshes]);
  const plane = useMemo((): CutPlane | null => {
    if (!object || !draft) return null;
    const [x, y] = middleOf(object);
    const { at, turn } = draft.plane;
    return { at: [at[0] + x, at[1] + y, at[2]], turn };
  }, [object, draft]);
  const [at, turn] = [plane?.at.join(), plane?.turn.join()];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const face = useMemo((): Face | null => (plane ? faceOf(bodies, plane, sectionOf(bodies, plane)) : null), [bodies, at, turn]);

  const pinsOnUpper = draft ? standOnUpper(draft) : false;
  const spreadLook = draft && draft.shape === "flat" && draft.joint !== "none" && draft.auto !== null ? draft.looks[draft.joint] : null;
  const count = draft?.auto ?? 0;
  const spreadPins = useMemo(
    () => (face && spreadLook ? goodPlaces(face, spreadLook, count, pinsOnUpper).map((k, i): Pin => ({ ...k, id: -1 - i })) : null),
    [face, spreadLook, count, pinsOnUpper],
  );

  const tool = useMemo((): CutTool | null => {
    if (!object || !draft || !plane || !face) return null;
    const { section } = face;
    const misses = isEmpty(section) || section.min[2] > -MARGIN || section.max[2] < MARGIN;
    const put = (patch: Partial<Draft>) => setDraft((d) => ({ ...(d?.part === object.id ? d : draft), ...patch }));
    const groove = draft.groove ?? grooveFor(section);
    const grooveOk = draft.shape === "flat" || grooveFits(groove, section);
    const joint = draft.shape === "flat" ? draft.joint : "none";
    const pins = joint === "none" ? [] : (spreadPins ?? draft.pins);
    const misfits = new Map(pins.flatMap((k) => {
      const why = misfitOf(face, k, pins, pinsOnUpper);
      return why ? [[k.id, why] as const] : [];
    }));
    const one = pins.find((k) => draft.picked.includes(k.id));
    const look = one ? lookOf(one) : draft.looks[joint === "none" ? "plug" : joint];
    // Touched by hand, they stay where they are from here on.
    const byHand = (next: Pin[]) => ({ pins: next, auto: null });
    const setPlane = (to: CutPlane) => {
      const [x, y] = middleOf(object);
      // The part always stays on both sides of the plane.
      const { min, max } = reachOf(bodies, to);
      const n = axesOf(to)[2];
      const by = min[2] > -MARGIN ? min[2] + MARGIN : max[2] < MARGIN ? max[2] - MARGIN : 0;
      const shift = Number.isFinite(by) ? by : 0;
      put({ plane: { at: [to.at[0] - x + n.x * shift, to.at[1] - y + n.y * shift, to.at[2] + n.z * shift], turn: to.turn } });
    };
    // The dovetail's tongue hangs from the upper half, which can't rest on it.
    const turnUpper = (from: Placing, to: Placing) => (draft.place.upper === from ? { place: { ...draft.place, upper: to } } : {});
    return {
      object,
      plane,
      section,
      misses,
      shape: draft.shape,
      keep: draft.keep,
      place: draft.together ? { upper: "keep", lower: "keep" } : draft.place,
      together: draft.together,
      groove,
      grooveOk,
      joint,
      look,
      pins,
      misfits,
      picked: draft.picked,
      placing: draft.placing && joint !== "none",
      pinsOnUpper,
      ready: !misses && grooveOk && misfits.size === 0 && (joint === "none" || pins.length > 0) && (draft.keep.upper || draft.keep.lower),
      setPlane,
      setDepth: (up) => {
        const by = Math.min(section.max[2] - section.min[2] - MARGIN, Math.max(MARGIN, up)) + section.min[2];
        const n = axesOf(plane)[2];
        setPlane({ ...plane, at: [plane.at[0] + n.x * by, plane.at[1] + n.y * by, plane.at[2] + n.z * by] });
      },
      change: (patch) =>
        put({
          ...patch,
          // Halves kept as one object need both of them.
          ...(patch.together ? { keep: { upper: true, lower: true } } : {}),
          ...(patch.placing === false ? { picked: [] } : {}),
          // From here on it keeps its size while the plane moves.
          ...(patch.shape === "dovetail" ? { groove, placing: false, ...turnUpper("onCut", "flip") } : {}),
          ...(patch.shape === "flat" ? turnUpper("flip", "onCut") : {}),
        }),
      setKeep: (side, keep) => {
        const next = { ...draft.keep, [side]: keep };
        // One of them always stays.
        if (!next.upper && !next.lower) next[side === "upper" ? "lower" : "upper"] = true;
        put({ keep: next, together: draft.together && keep });
      },
      setPlace: (side, how) => put({ place: { ...draft.place, [side]: how } }),
      setGroove: (patch) => put({ groove: { ...groove, ...patch } }),
      setJoint: (kind) => {
        if (kind === "none") return put({ joint: kind, placing: false, picked: [] });
        // The ones put there by hand change kind and stay where they are.
        const own = draft.auto === null && draft.pins.length > 0;
        put({ joint: kind, placing: true, picked: [], ...(own ? { pins: draft.pins.map((k) => ({ ...k, ...draft.looks[kind] })) } : { auto: draft.auto ?? 2 }) });
      },
      setLook: (patch) => {
        if (joint === "none") return;
        const some = draft.picked.length > 0;
        put({
          looks: some ? draft.looks : { ...draft.looks, [joint]: { ...draft.looks[joint], ...patch } },
          ...(some || draft.auto === null ? byHand(pins.map((k) => (!some || draft.picked.includes(k.id) ? { ...k, ...patch } : k))) : {}),
        });
      },
      addPin: (x, y) => {
        if (joint === "none") return;
        const pin: Pin = { ...draft.looks[joint], x, y, id: nextPin++ };
        put({ ...byHand([...pins, pin]), picked: [] });
      },
      movePins: (to) => put(byHand(pins.map((k) => ({ ...k, ...to.find((m) => m.id === k.id) })))),
      removePins: (ids) => put({ ...byHand(pins.filter((k) => !ids.includes(k.id))), picked: draft.picked.filter((id) => !ids.includes(id)) }),
      pick: (ids) => put({ picked: ids }),
      spread: (count) => put({ auto: count, picked: [] }),
      asked: spreadPins && spreadPins.length < count ? count : null,
      reset: () => setDraft(null),
      options: () => ({
        origin: plane.at,
        rotation: plane.turn,
        upper: draft.keep.upper ? (draft.together ? "keep" : draft.place.upper) : null,
        lower: draft.keep.lower ? (draft.together ? "keep" : draft.place.lower) : null,
        joint:
          draft.shape === "dovetail"
            ? { kind: "dovetail", ...groove }
            : joint === "none" || pins.length === 0
              ? { kind: "none" }
              : { kind: "connectors", list: pins.map(({ x, y, ...k }) => ({ x, y, ...lookOf(k) })), pinsOnUpper },
      }),
    };
  }, [object, draft, plane, face, bodies, pinsOnUpper, spreadPins, count]);

  // While the face is open, the keys are for the connectors on it, not for the part.
  const placing = tool?.placing ?? false;
  useEffect(() => {
    if (!tool || !placing) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [contenteditable], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      const done = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (e.key === "Delete" || e.key === "Backspace") {
        done();
        tool.removePins(tool.picked);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        done();
        tool.pick(tool.pins.map((k) => k.id));
      } else if (e.key === "Escape") {
        done();
        if (tool.picked.length > 0) tool.pick([]);
        else tool.change({ placing: false });
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [tool, placing]);

  return tool;
}

function lookOf(k: ConnectorLook): ConnectorLook {
  const { kind, shape, tapered, angle, size, depth, sizeTolerance, depthTolerance, bulge, slot } = k;
  return { kind, shape, tapered, angle, size, depth, sizeTolerance, depthTolerance, bulge, slot };
}
