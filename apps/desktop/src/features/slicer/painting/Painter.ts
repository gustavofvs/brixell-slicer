import type { MeshData } from "../api";
import { orientMatrix } from "../geometry";
import { channelOf, corner, EMPTY_PAINT, PaintStroke, valueAt, valueOf, type ObjectPaint, type PaintMode, type V3 } from "../paint";
import { meshCache } from "../meshCache";
import type { PlateObject } from "../state";
import { setLive } from "./live";
import { paintColor, strokeGeometry } from "./overlay";
import { partsFrom, partsIfReady } from "./parts";
import { heightRow } from "./swaps";
import { flood, topologyIfReady, topologyOf } from "./topology";

/** How the paint goes on. `stamp` puts the painting of one part on the next one clicked. */
export type PaintTool = "brush" | "area" | "height" | "swap" | "stamp";
/** What the area tool fills: a face up to its edges, or a whole shape. */
export type AreaBy = "face" | "shape";

export interface PaintOptions {
  tool: PaintTool;
  mode: PaintMode;
  /** The eraser is out (Shift and Option do the same for one stroke). */
  erase: boolean;
  /** Brush radius on the plate, mm. */
  radius: number;
  areaBy: AreaBy;
  /** Sharpest edge a face goes over, degrees. */
  angle: number;
  /** How big a shape is, coarse to fine. */
  level: 0 | 1 | 2;
  /** Thickness of a band, mm. */
  band: number;
  /** Paint the copies of the part at the same time. */
  together: boolean;
  slotColors: string[];
  layer: number;
}

/** Where the pointer touches a part, in the part's own coordinates. */
export interface PaintHit {
  id: number;
  mesh: MeshData;
  tri: number;
  at: V3;
  /** Triangles the brush reaches from there. */
  under: (radius: number) => number[];
}

export interface PaintItem {
  id: number;
  paint: ObjectPaint | undefined;
  filament?: number;
}

/** The plate and the panel as they are now. */
export interface PaintHost {
  options: PaintOptions;
  objects: PlateObject[];
  /** Copies of a part on the plate, without it. */
  copies: (id: number) => number[];
  commit: (items: PaintItem[]) => void;
  stamp: (id: number) => void;
}

/** What one stroke works with. */
interface Work {
  object: PlateObject;
  before: ObjectPaint;
  erase: boolean;
  stroke: PaintStroke;
  /** Height where a band started. */
  from: number;
  /** What was under the pointer at the start. */
  value: number;
}

/** The value of the piece of a triangle the pointer is on. */
function valueUnder({ mesh, tri, at }: PaintHit, stroke: PaintStroke): number {
  const tree = stroke.tree(tri);
  if (typeof tree === "number") return tree;
  const [a, b, c] = corner(mesh, tri);
  const minus = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const [ab, ac, ap] = [minus(b, a), minus(c, a), minus(at, a)];
  const [d00, d01, d11, d20, d21] = [dot(ab, ab), dot(ab, ac), dot(ac, ac), dot(ap, ab), dot(ap, ac)];
  const den = d00 * d11 - d01 * d01 || 1;
  return valueAt(tree, (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den);
}

/** Turns the pointer over a part into paint. One per window: there is one pointer. */
export class Painter {
  private work: Work | null = null;
  /** The area under the pointer, so moving inside it costs nothing. */
  private hovered: { key: string; has: Uint8Array | null } | null = null;
  private frame = 0;
  /** What was asked for on a part whose shapes were not known yet: done as soon as they are. */
  private waiting: { hit: PaintHit; rub: boolean; click: boolean } | null = null;
  private heights: { mesh: MeshData; row: string; low: Float32Array; high: Float32Array } | null = null;

  constructor(private host: PaintHost) {}

  update(host: PaintHost) {
    this.host = host;
  }

  private object(id: number) {
    return this.host.objects.find((o) => o.id === id);
  }

  get options() {
    return this.host.options;
  }

  down(hit: PaintHit, rub: boolean) {
    const { tool, mode, erase } = this.host.options;
    if (tool === "stamp") {
      this.host.stamp(hit.id);
      return;
    }
    const object = this.object(hit.id);
    if (!object) return;
    const before = object.paint ?? EMPTY_PAINT;
    setLive({ hover: null });
    this.hovered = null;
    this.waiting = null;
    if (this.unknown(hit)) {
      this.wait({ hit, rub, click: true });
      return;
    }
    const stroke = new PaintStroke(hit.mesh, before, mode);
    this.work = { object, before, erase: erase || rub, stroke, from: this.heightOf(object, hit), value: valueUnder(hit, stroke) };
    this.apply(hit);
  }

  move(hit: PaintHit) {
    if (!this.work || hit.id !== this.work.object.id) return;
    const { tool } = this.host.options;
    // One click does it for these; dragging the area tool goes on to the next areas.
    if (tool === "swap" || (tool === "area" && this.work.stroke.touched.has(hit.tri))) return;
    this.apply(hit);
  }

  up() {
    const work = this.work;
    if (!work) return;
    this.work = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { object, stroke } = work;
    const paint = stroke.finish();
    const { tool, mode } = this.host.options;
    const ids = this.ids(object.id);
    // Changing the colour of what is not painted is changing the part's filament.
    const body = tool === "swap" && !work.erase && typeof mode === "object" && work.value === 0;
    if (body) this.host.commit(ids.map((id) => ({ id, paint: this.object(id)?.paint, filament: mode.color })));
    else if (paint !== work.before) this.host.commit(ids.map((id) => ({ id, paint })));
    setLive({ stroke: null });
  }

  /** Drops the stroke in progress and what is shown under the pointer. */
  cancel() {
    this.work = null;
    this.waiting = null;
    this.hovered = null;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    setLive({ stroke: null, hover: null, cursor: null });
  }

  /** Shows what a click there would do; null when the pointer left the part. */
  hover(hit: PaintHit | null, rub = false) {
    // A click that waits is not forgotten because the pointer went on.
    if (this.waiting && !this.waiting.click) this.waiting = null;
    if (!hit) {
      this.hovered = null;
      setLive({ hover: null, cursor: null });
      return;
    }
    const o = this.host.options;
    const object = this.object(hit.id);
    if (!object) return;
    if (o.tool === "brush") {
      const erase = o.erase || rub;
      const color = erase ? "#ffffff" : paintColor(channelOf(o.mode), valueOf(o.mode), o.slotColors, "#cccccc");
      setLive({ hover: null, cursor: { id: hit.id, at: hit.at, radius: o.radius / object.placement.scale, color } });
      return;
    }
    if (o.tool === "stamp" || this.work) {
      setLive({ hover: null, cursor: null });
      return;
    }
    if (this.unknown(hit)) {
      if (!this.waiting) this.wait({ hit, rub, click: false });
      return;
    }
    const erase = o.erase || rub;
    const band = o.tool === "height" ? Math.round(this.heightOf(object, hit) / o.layer) : 0;
    const key = [o.tool, hit.id, JSON.stringify(o.mode), erase, o.areaBy, o.angle, o.level, o.band, band, object.filament].join("|");
    if (this.hovered?.key === key && (this.hovered.has === null || this.hovered.has[hit.tri])) return;
    const before = object.paint ?? EMPTY_PAINT;
    const stroke = new PaintStroke(hit.mesh, before, o.mode);
    const has = this.paint(stroke, hit, object, erase, this.heightOf(object, hit));
    this.hovered = { key, has };
    setLive({
      cursor: null,
      hover: stroke.touched.size > 0 ? { ids: new Set(this.ids(hit.id)), geometry: strokeGeometry(stroke, o.slotColors, this.bare(object)) } : null,
    });
  }

  private unknown({ mesh }: PaintHit): boolean {
    const { tool, areaBy } = this.host.options;
    return tool === "area" && (areaBy === "shape" ? partsIfReady(mesh) : topologyIfReady(mesh)) === null;
  }

  private wait(asked: NonNullable<Painter["waiting"]>) {
    this.waiting = asked;
    const { hit, rub, click } = asked;
    const { areaBy } = this.host.options;
    const job: Promise<unknown> = areaBy === "shape" ? partsFrom(meshCache.getLight(hit.id) ?? hit.mesh, hit.mesh) : topologyOf(hit.mesh);
    job.then(
      () => {
        // Another tool, another click or another place since then: that one counts.
        const { tool, areaBy: now } = this.host.options;
        if (this.waiting !== asked) return;
        this.waiting = null;
        if (tool !== "area" || now !== areaBy) return;
        if (!click) this.hover(hit, rub);
        else {
          this.down(hit, rub);
          this.up();
        }
      },
      () => {
        if (this.waiting === asked) this.waiting = null;
      },
    );
  }

  private ids(id: number) {
    return this.host.options.together ? [id, ...this.host.copies(id)] : [id];
  }

  private bare(object: PlateObject) {
    return this.host.options.slotColors[object.filament - 1] ?? "#cccccc";
  }

  private apply(hit: PaintHit) {
    const work = this.work!;
    const { tool, mode } = this.host.options;
    // A band follows the pointer both ways, so it is drawn anew; the others add up.
    if (tool === "height") work.stroke = new PaintStroke(hit.mesh, work.before, mode);
    this.paint(work.stroke, hit, work.object, work.erase, work.from);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.work !== work) return;
      const geometry = strokeGeometry(work.stroke, this.host.options.slotColors, this.bare(work.object));
      setLive({ stroke: { ids: new Set(this.ids(work.object.id)), geometry } });
    });
  }

  /** Puts the tool's paint at `hit`. Gives the triangles that would end up the same from any of them, or null when that changes with every move. */
  private paint(stroke: PaintStroke, hit: PaintHit, object: PlateObject, erase: boolean, from: number): Uint8Array | null {
    const o = this.host.options;
    if (o.tool === "brush") {
      const radius = o.radius / object.placement.scale;
      stroke.brush(hit.under(radius), hit.at, radius, erase);
      return null;
    }
    if (o.tool === "height") {
      const to = this.heightOf(object, hit);
      const snap = (h: number) => Math.round(h / o.layer) * o.layer;
      const low = snap(Math.min(from, to) - o.band / 2);
      const high = snap(Math.max(from, to) + o.band / 2);
      const { up, offset } = heightRow(orientMatrix(object.report, object.placement), object.footprint.lift);
      const lows = this.heightsOf(object, hit.mesh);
      const near: number[] = [];
      for (let t = 0; t < lows.low.length; t++) if (lows.high[t]! > low && lows.low[t]! < high) near.push(t);
      stroke.band(near, up, offset, low, high, (o.layer * 2) / object.placement.scale, erase);
      return null;
    }
    const value = valueUnder(hit, stroke);
    if (o.tool === "swap") {
      stroke.fill(new Uint8Array(hit.mesh.indices.length / 3).keys(), erase, value);
      return Uint8Array.from({ length: hit.mesh.indices.length / 3 }, (_, t) => (stroke.touched.has(t) ? 1 : 0));
    }
    if (o.areaBy === "shape") {
      const parts = partsIfReady(hit.mesh);
      if (!parts) return null;
      const labels = parts.labels[o.level];
      const mine = labels[hit.tri];
      const has = labels.map((l) => (l === mine ? 1 : 0));
      const tris: number[] = [];
      for (let t = 0; t < has.length; t++) if (has[t]) tris.push(t);
      stroke.fill(tris, erase);
      return Uint8Array.from(has);
    }
    const topology = topologyIfReady(hit.mesh);
    if (!topology) return null;
    // The fill stops where another colour begins, so painted areas can be filled again one by one.
    const area = flood(topology, hit.tri, o.angle, (t) => {
      const tree = stroke.tree(t);
      return typeof tree !== "number" || tree === value;
    });
    stroke.fill(area.tris, erase, value);
    return area.has;
  }

  private heightOf(object: PlateObject, hit: PaintHit): number {
    const { up, offset } = heightRow(orientMatrix(object.report, object.placement), object.footprint.lift);
    return up[0] * hit.at[0] + up[1] * hit.at[1] + up[2] * hit.at[2] + offset;
  }

  /** Lowest and highest point of every triangle, kept while the part stands the same way. */
  private heightsOf(object: PlateObject, mesh: MeshData) {
    const { up, offset } = heightRow(orientMatrix(object.report, object.placement), object.footprint.lift);
    const row = [...up, offset].join();
    if (this.heights?.mesh === mesh && this.heights.row === row) return this.heights;
    const count = mesh.indices.length / 3;
    const low = new Float32Array(count);
    const high = new Float32Array(count);
    const { positions: p, indices } = mesh;
    for (let t = 0; t < count; t++) {
      let [lo, hi] = [Infinity, -Infinity];
      for (let k = 0; k < 3; k++) {
        const v = indices[t * 3 + k]! * 3;
        const h = up[0] * p[v]! + up[1] * p[v + 1]! + up[2] * p[v + 2]! + offset;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      low[t] = lo;
      high[t] = hi;
    }
    return (this.heights = { mesh, row, low, high });
  }
}
