import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { api } from "../api";
import { meshCache } from "../meshCache";
import { channelOf, isEmptyPaint, type PaintMode } from "../paint";
import { effectiveValues, severalFilaments, type PlateObject } from "../state";
import { useSlicer } from "../SlicerContext";
import { paintFor, sameShape } from "./copy";
import { setLive } from "./live";
import { Painter, type PaintHost, type PaintItem, type PaintOptions, type PaintTool } from "./Painter";
import { partsFrom } from "./parts";

const MIN_RADIUS = 0.5;
const MAX_RADIUS = 50;

/** The whole mesh of a part, asked for when only its light copy is at hand. */
export async function wholeMesh(id: number) {
  const known = meshCache.get(id);
  if (known) return known;
  const mesh = await api.mesh(id);
  meshCache.set(id, mesh);
  return mesh;
}

/** Whether two parts are the same piece: a copy made here or the same file opened twice. */
function isCopy(a: PlateObject, b: PlateObject): boolean {
  if (a.report.triangleCount !== b.report.triangleCount) return false;
  const [x, y] = [meshCache.getLight(a.id), meshCache.getLight(b.id)];
  return x && y ? sameShape(x, y) : (a.instanceOf ?? a.id) === (b.instanceOf ?? b.id);
}

/** Everything the paint tool keeps while it is out: brush, colour, what it repeats on. */
export function usePainting(on: boolean) {
  const { state, dispatch } = useSlicer();
  const several = severalFilaments(state);
  const slotColors = useMemo(() => state.slots.map((s) => s.color), [state.slots]);
  const colors = several ? slotColors.length : 1;
  const [options, setOptions] = useState<Omit<PaintOptions, "slotColors" | "layer">>({
    tool: "brush",
    mode: { color: 2 },
    erase: false,
    radius: 2,
    areaBy: "shape",
    angle: 30,
    level: 1,
    band: 2,
    together: true,
  });
  // A colour that is gone (or never was) falls back to one there is.
  const mode: PaintMode = typeof options.mode !== "object" ? options.mode : colors < 2 ? "supportEnforce" : { color: Math.min(options.mode.color, colors) };
  // Bands and colour changes are for colours.
  const tool: PaintTool = channelOf(mode) !== "color" && (options.tool === "height" || options.tool === "swap") ? "brush" : options.tool;
  const layer = Number(effectiveValues(state).layer_height) || 0.2;
  const full: PaintOptions = { ...options, mode, tool, slotColors, layer };
  const change = useCallback((patch: Partial<typeof options>) => setOptions((o) => ({ ...o, ...patch })), []);

  const selected = state.objects.find((o) => o.id === state.selectedId);
  const copies = useMemo(() => (on && selected ? state.objects.filter((o) => o !== selected && isCopy(selected, o)).map((o) => o.id) : []), [on, selected, state.objects]);

  const commit = useCallback((items: PaintItem[]) => dispatch({ type: "setPaints", items }), [dispatch]);

  const { objects, selectedId } = state;
  /** Paints other parts as `from` is: its colours and its filament. */
  const repeat = useCallback(
    async (from: number, to: number[]) => {
      const source = objects.find((o) => o.id === from);
      const targets = to.filter((id) => id !== from);
      if (!source || targets.length === 0) return;
      const work = async () => {
        const mesh = await wholeMesh(from);
        const items: PaintItem[] = [];
        for (const id of targets) items.push({ id, paint: await paintFor(mesh, source.paint, await wholeMesh(id)), filament: source.filament });
        commit(items);
      };
      // Copies are there at once; only a different part takes long enough to say so.
      const slow = window.setTimeout(() => toast.loading(t.paint.repeat.working, { id: "paint-repeat" }), 250);
      try {
        await work();
        toast.success(t.paint.repeat.done(targets.length), { id: "paint-repeat" });
      } catch {
        toast.error(t.paint.repeat.failed, { id: "paint-repeat" });
      } finally {
        window.clearTimeout(slow);
      }
    },
    [commit, objects],
  );

  const host: PaintHost = {
    options: full,
    objects,
    copies: (id) => {
      const own = objects.find((o) => o.id === id);
      return own ? objects.filter((o) => o !== own && isCopy(own, o)).map((o) => o.id) : [];
    },
    commit,
    stamp: (id) => {
      if (selectedId !== null) void repeat(selectedId, [id]);
    },
  };
  const [painter] = useState(() => new Painter(host));
  useEffect(() => painter.update(host));
  useEffect(() => {
    if (!on) painter.cancel();
  }, [on, painter]);
  // What a click would do changes with the tool: the old answer goes away.
  useEffect(() => setLive({ hover: null, cursor: null }), [tool, options.areaBy, options.level, options.angle]);

  // The shapes are worked out as soon as someone may click on one.
  const wantsShapes = on && tool === "area" && options.areaBy === "shape";
  const [looking, setLooking] = useState<"no" | "yes" | "failed">("no");
  const shapeId = wantsShapes ? state.selectedId : null;
  useEffect(() => {
    if (shapeId === null) return;
    let here = true;
    const wait = window.setTimeout(() => here && setLooking("yes"), 150);
    void wholeMesh(shapeId)
      .then((mesh) => partsFrom(meshCache.getLight(shapeId) ?? mesh, mesh))
      .then(
        () => here && setLooking("no"),
        () => here && setLooking("failed"),
      )
      .finally(() => window.clearTimeout(wait));
    return () => {
      here = false;
      window.clearTimeout(wait);
      setLooking("no");
    };
  }, [shapeId]);

  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
      const o = painter.options;
      const color = Number(e.key);
      if (Number.isInteger(color) && color >= 1 && color <= colors && colors > 1) change({ mode: { color }, erase: false });
      else if (e.key === "[" || e.key === "]") {
        const grow = e.key === "]" ? 1.25 : 0.8;
        const next = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v * grow * 10) / 10));
        change(o.tool === "height" ? { band: next(o.band, 0.2, 100) } : { radius: next(o.radius, MIN_RADIUS, MAX_RADIUS) });
      } else if (e.key === "Escape") {
        painter.cancel();
        if (o.tool === "stamp") change({ tool: "brush" });
      } else return;
      // The numbers also turn the camera; with the brush out they are colours.
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [on, colors, change, painter]);

  return {
    painter: on ? painter : null,
    options: full,
    change,
    selected,
    objects: state.objects,
    /** Copies of the selected part on the plate. */
    copies,
    others: state.objects.filter((o) => o.id !== state.selectedId).map((o) => o.id),
    several,
    canPaintColors: colors > 1,
    painted: !isEmptyPaint(selected?.paint),
    looking,
    commit,
    repeat,
    layer,
  };
}

export type Painting = ReturnType<typeof usePainting>;
