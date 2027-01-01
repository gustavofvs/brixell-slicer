import { BufferAttribute, BufferGeometry, Color } from "three";
import type { MeshData } from "../api";
import { corner, leaves, point, wholeValues, type ObjectPaint, type PaintChannel, type PaintStroke, type PaintTree } from "../paint";
import { PAINT_COLORS } from "../viewport/colors";

/** Colour a value of a channel is drawn in; `bare` is the part's own colour, for what a stroke rubs out. */
export function paintColor(channel: PaintChannel, value: number, slotColors: string[], bare: string): string {
  if (value === 0) return bare;
  if (channel === "color") return slotColors[value - 1] ?? "#cccccc";
  if (channel === "fuzzy") return PAINT_COLORS.fuzzy;
  return PAINT_COLORS[channel === "support" ? (value === 1 ? "supportEnforce" : "supportBlock") : value === 1 ? "seamEnforce" : "seamBlock"];
}

/** Collects painted triangles and pieces of them into one mesh lit like the surface under it. */
class Builder {
  private pos: Float32Array;
  private col: Float32Array;
  private nor: Int8Array;
  private n = 0;

  constructor(
    private readonly mesh: MeshData,
    triangles: number,
  ) {
    this.pos = new Float32Array(triangles * 9);
    this.col = new Float32Array(triangles * 9);
    this.nor = new Int8Array(triangles * 12);
  }

  whole(t: number, c: Color) {
    const { indices, positions, normals } = this.mesh;
    const flat = normals ? null : flatNormal(this.mesh, t);
    for (let k = 0; k < 3; k++) {
      const at = indices[t * 3 + k]!;
      const i = this.n++;
      for (let a = 0; a < 3; a++) {
        this.pos[i * 3 + a] = positions[at * 3 + a]!;
        this.nor[i * 4 + a] = normals ? normals[at * 4 + a]! : flat![a]!;
      }
      this.col[i * 3] = c.r;
      this.col[i * 3 + 1] = c.g;
      this.col[i * 3 + 2] = c.b;
    }
  }

  pieces(t: number, parts: ReturnType<typeof leaves>, colorOf: (value: number) => Color) {
    const c = corner(this.mesh, t);
    const { indices, normals } = this.mesh;
    const flat = normals ? null : flatNormal(this.mesh, t);
    for (const { corners, value } of parts) {
      const color = colorOf(value);
      for (const [u, v] of corners) {
        const i = this.n++;
        this.pos.set(point(c, [u, v]), i * 3);
        for (let a = 0; a < 3; a++) {
          const at = (k: number) => normals![indices[t * 3 + k]! * 4 + a]!;
          this.nor[i * 4 + a] = normals ? at(0) * (1 - u - v) + at(1) * u + at(2) * v : flat![a]!;
        }
        this.col[i * 3] = color.r;
        this.col[i * 3 + 1] = color.g;
        this.col[i * 3 + 2] = color.b;
      }
    }
  }

  done(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(this.pos, 3));
    g.setAttribute("color", new BufferAttribute(this.col, 3));
    g.setAttribute("normal", new BufferAttribute(this.nor, 4, true));
    return g;
  }
}

/** The face normal of a triangle, packed like the part's normals (±127 = ±1). */
function flatNormal(mesh: MeshData, t: number): number[] {
  const [a, b, c] = corner(mesh, t);
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]] as const;
  const len = Math.hypot(...n) || 1;
  return n.map((x) => Math.round((x / len) * 127));
}

/** Colours made once per value. */
function colorsOf(channel: PaintChannel, slotColors: string[], bare: string) {
  const made = new Map<number, Color>();
  return (value: number) => {
    let c = made.get(value);
    if (!c) made.set(value, (c = new Color(paintColor(channel, value, slotColors, bare))));
    return c;
  };
}

function buildPaint(mesh: MeshData, paint: ObjectPaint, slotColors: string[], channels: PaintChannel[]): BufferGeometry {
  const count = mesh.indices.length / 3;
  let total = 0;
  const layers = channels.map((channel) => {
    const whole = wholeValues(paint, channel, count);
    for (let t = 0; t < count; t++) if (whole[t]) total++;
    const fine = Object.entries(paint.fine?.[channel] ?? {})
      .filter(([t]) => Number(t) < count)
      .map(([t, tree]) => [Number(t), leaves(tree)] as const);
    for (const [, l] of fine) total += l.length;
    return { channel, whole, fine };
  });
  const b = new Builder(mesh, total);
  for (const { channel, whole, fine } of layers) {
    const color = colorsOf(channel, slotColors, "#cccccc");
    for (let t = 0; t < count; t++) if (whole[t]) b.whole(t, color(whole[t]!));
    for (const [t, l] of fine) b.pieces(t, l, color);
  }
  return b.done();
}

const cache = new WeakMap<ObjectPaint, Map<string, { mesh: MeshData; geometry: BufferGeometry; users: number }>>();

/** The painted surface of a part. Copies share their paint and their mesh, so they share this too. */
export function paintGeometry(mesh: MeshData, paint: ObjectPaint, slotColors: string[], marks: boolean) {
  const key = `${marks}|${slotColors.join()}`;
  let byKey = cache.get(paint);
  if (!byKey) cache.set(paint, (byKey = new Map()));
  let entry = byKey.get(key);
  if (!entry || entry.mesh.positions !== mesh.positions) {
    entry = { mesh, geometry: buildPaint(mesh, paint, slotColors, marks ? ["color", "fuzzy", "support", "seam"] : ["color", "fuzzy"]), users: 0 };
    byKey.set(key, entry);
  }
  const mine = entry;
  return {
    geometry: mine.geometry,
    retain: () => {
      mine.users++;
      return () => {
        if (--mine.users > 0) return;
        mine.geometry.dispose();
        if (byKey.get(key) === mine) byKey.delete(key);
      };
    },
  };
}

/** What a stroke changed, with what it rubbed out in the part's own colour. */
export function strokeGeometry(stroke: PaintStroke, slotColors: string[], bare: string): BufferGeometry {
  const { mesh, channel, touched } = stroke;
  const color = colorsOf(channel, slotColors, bare);
  const split: [number, ReturnType<typeof leaves>][] = [];
  let total = touched.size;
  for (const t of touched) {
    const tree: PaintTree = stroke.tree(t);
    if (typeof tree === "number") continue;
    const l = leaves(tree, true);
    split.push([t, l]);
    total += l.length - 1;
  }
  const b = new Builder(mesh, total);
  for (const t of touched) {
    const tree = stroke.tree(t);
    if (typeof tree === "number") b.whole(t, color(tree));
  }
  for (const [t, l] of split) b.pieces(t, l, color);
  return b.done();
}
