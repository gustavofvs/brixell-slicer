import type { MeshData } from "../api";
import { centroids, EMPTY_PAINT, isEmptyPaint, PaintStroke, withValues, type ObjectPaint } from "../paint";
import type { Parts } from "./parts";
import { countSwaps, heightRow, type Turn } from "./swaps";
import type { Topology } from "./topology";

/** A filament on hand. */
export interface Spool {
  /** Slot, from 1. */
  slot: number;
  color: string;
  material: string;
}

export type IdeaKind = "details" | "shapes" | "bands" | "fade";

/** A way to paint a part with the filaments on hand. */
export interface Idea {
  kind: IdeaKind;
  /** Filament of the part itself: what is left unpainted. */
  base: number;
  /** Filament of each shape, by its number at `level`; or bands of height from the plate up. */
  fill: { by: "shape"; level: 0 | 1 | 2; slots: number[] } | { by: "height"; bands: { from: number; to: number; slot: number }[] };
  /** Filaments it uses, the base first. */
  slots: number[];
  /** About how many filament changes it costs. */
  swaps: number;
}

/** OKLab, where distances match what the eye sees. */
export function lab(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0;
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const contrast = (a: string, b: string) => {
  const [x, y] = [lab(a), lab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** Closer than this, two filaments look the same on a print. */
const ALIKE = 0.06;

/**
 * The filaments an idea may use: the part's own first, then those that contrast most with it.
 * Only the same material (PLA does not stick to PETG), and one of each colour.
 */
export function palette(spools: Spool[], base: number): Spool[] {
  const own = spools.find((s) => s.slot === base) ?? spools[0];
  if (!own) return [];
  const out = [own];
  const rest = spools.filter((s) => s !== own && s.material === own.material).sort((a, b) => contrast(b.color, own.color) - contrast(a.color, own.color));
  for (const s of rest) if (out.every((o) => contrast(o.color, s.color) > ALIKE)) out.push(s);
  return out;
}

export interface Subject {
  /** The mesh the shapes were worked out on (the light copy of a dense part). */
  mesh: MeshData;
  topology: Topology;
  parts: Parts;
  orient: Turn;
  lift: number;
  height: number;
  /** Layer height, mm. */
  layer: number;
}

interface Shape {
  label: number;
  area: number;
  from: number;
  to: number;
  touches: Set<number>;
}

function shapesAt(s: Subject, level: 0 | 1 | 2): Shape[] {
  const labels = s.parts.labels[level];
  const { up, offset } = heightRow(s.orient, s.lift);
  const { positions, indices } = s.mesh;
  const out: Shape[] = Array.from({ length: s.parts.counts[level] }, (_, label) => ({ label, area: 0, from: Infinity, to: -Infinity, touches: new Set() }));
  for (let t = 0; t < labels.length; t++) {
    const shape = out[labels[t]!]!;
    shape.area += s.topology.areas[t]!;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]! * 3;
      const h = up[0] * positions[v]! + up[1] * positions[v + 1]! + up[2] * positions[v + 2]! + offset;
      shape.from = Math.min(shape.from, h);
      shape.to = Math.max(shape.to, h);
      const o = s.topology.neighbors[t * 3 + k]!;
      if (o >= 0 && labels[o] !== labels[t]) shape.touches.add(labels[o]!);
    }
  }
  return out.filter((x) => x.area > 0).sort((a, b) => b.area - a.area);
}

/** Shapes that belong together get one colour: a pair of ears, four wheels, the letters of a word. */
function groupsOf(shapes: Shape[], total: number, layer: number): Shape[][] {
  const groups: Shape[][] = [];
  for (const s of shapes) {
    const like = groups.find(([g]) => {
      const sameHeights = Math.abs(g!.from - s.from) < layer * 2 && Math.abs(g!.to - s.to) < layer * 2;
      const small = g!.area < total * 0.08 && s.area < total * 0.08;
      return sameHeights && (small || s.area / g!.area > 0.8);
    });
    if (like) like.push(s);
    else groups.push([s]);
  }
  return groups;
}

/** Heights where one colour can end and the next begin: on top of a flat step, or where the part is narrowest. */
export function stepsOf(s: Subject): number[] {
  const { up, offset } = heightRow(s.orient, s.lift);
  const bins = Math.max(1, Math.min(4_000, Math.round(s.height / s.layer)));
  const at = (h: number) => Math.min(bins - 1, Math.max(0, Math.floor((h / s.height) * bins)));
  const flat = new Float64Array(bins);
  const walls = new Float64Array(bins);
  const centers = centroids(s.mesh);
  const len = Math.hypot(...up) || 1;
  let ground = 0;
  for (let t = 0; t < s.topology.count; t++) {
    const area = s.topology.areas[t]!;
    const n = s.topology.normals;
    const facing = (n[t * 3]! * up[0] + n[t * 3 + 1]! * up[1] + n[t * 3 + 2]! * up[2]) / len;
    const h = up[0] * centers[t * 3]! + up[1] * centers[t * 3 + 1]! + up[2] * centers[t * 3 + 2]! + offset;
    if (facing > 0.99) {
      flat[at(h)]! += area;
      ground += area;
    } else if (Math.abs(facing) < 0.95) walls[at(h)]! += area * Math.sqrt(1 - facing * facing);
  }
  const mm = (bin: number) => (bin / bins) * s.height;
  const [low, high] = [Math.max(1, Math.floor(bins * 0.06)), Math.min(bins - 1, Math.ceil(bins * 0.96))];
  const steps: { h: number; size: number }[] = [];
  for (let i = low; i < high; i++) if (flat[i]! > ground * 0.12) steps.push({ h: mm(i + 0.5), size: flat[i]! / ground });
  if (steps.length === 0) {
    // No flat step: the necks, seen through a window so single layers do not count.
    const window = Math.max(1, Math.round(bins * 0.03));
    const soft = walls.map((_, i) => {
      const from = Math.max(0, i - window);
      const to = Math.min(bins, i + window + 1);
      return walls.slice(from, to).reduce((a, b) => a + b, 0) / (to - from);
    });
    const span = Math.max(1, Math.round(bins * 0.12));
    for (let i = Math.floor(bins * 0.12); i < bins * 0.88; i++) {
      const left = Math.max(...soft.slice(Math.max(0, i - span), i));
      const right = Math.max(...soft.slice(i + 1, i + span + 1));
      const around = soft.slice(Math.max(0, i - span), i + span + 1);
      const deep = 1 - soft[i]! / Math.min(left, right);
      if (soft[i] === Math.min(...around) && deep > 0.08) steps.push({ h: mm(i + 0.5), size: deep });
    }
  }
  const out: number[] = [];
  for (const { h } of steps.sort((a, b) => b.size - a.size)) if (out.every((o) => Math.abs(o - h) > s.height * 0.08)) out.push(h);
  return out;
}

/**
 * Ways to paint the part with these filaments (the part's own first), each with what it costs in
 * filament changes. `turn` counts up to see other combinations.
 */
export function ideasFor(s: Subject, colors: Spool[], turn = 0): Idea[] {
  if (colors.length < 2) return [];
  // Every full round of accents, another filament takes the body.
  const others = colors.length - 1;
  const shift = Math.floor(turn / others) % colors.length;
  const [body, ...rest] = [...colors.slice(shift), ...colors.slice(0, shift)] as [Spool, ...Spool[]];
  const accents = rest.map((_, i) => rest[(i + turn) % others]!);
  const total = s.topology.areas.reduce((a, b) => a + b, 0);
  const row = heightRow(s.orient, s.lift);
  const ideas: Idea[] = [];

  const byShape = (kind: IdeaKind, level: 0 | 1 | 2, slotOf: Map<number, number>) => {
    const slots = Array.from({ length: s.parts.counts[level] }, (_, l) => slotOf.get(l) ?? body.slot);
    const used = [body.slot, ...new Set(slots.filter((x) => x !== body.slot))];
    if (used.length < 2) return;
    const labels = s.parts.labels[level];
    ideas.push({ kind, base: body.slot, fill: { by: "shape", level, slots }, slots: used, swaps: countSwaps(s.mesh, row, s.layer, body.slot, (t) => slots[labels[t]!]!) });
  };

  // The small shapes stand out from the body: eyes, buttons, letters.
  {
    const shapes = shapesAt(s, 2);
    const small = shapes.slice(1).filter((x) => x.area < total * 0.12);
    if (small.length > 0) byShape("details", 2, new Map(small.map((x) => [x.label, accents[0]!.slot])));
  }

  // Each big shape in a colour of its own, neighbours never alike when there are colours enough.
  {
    const level = s.parts.counts[1] > 1 ? 1 : 2;
    const groups = groupsOf(shapesAt(s, level), total, s.layer);
    const slotOf = new Map<number, number>();
    groups.slice(1).forEach((group, i) => {
      const near = new Set(group.flatMap((g) => [...g.touches]).map((l) => slotOf.get(l)));
      const order = accents.map((_, k) => accents[(i + k) % accents.length]!);
      const pick = order.find((c) => !near.has(c.slot)) ?? order[0]!;
      for (const g of group) slotOf.set(g.label, pick.slot);
    });
    byShape("shapes", level, slotOf);
  }

  const byHeight = (kind: IdeaKind, cuts: number[], order: Spool[]) => {
    // On a layer border, so no layer has two colours.
    const at = [...new Set(cuts.map((h) => Math.round(h / s.layer) * s.layer))].filter((h) => h > s.layer && h < s.height - s.layer).sort((a, b) => a - b);
    if (at.length === 0) return;
    const bands = [0, ...at].map((from, i) => ({ from, to: at[i] ?? Infinity, slot: order[i]!.slot }));
    ideas.push({ kind, base: order[0]!.slot, fill: { by: "height", bands }, slots: [...new Set(bands.map((b) => b.slot))], swaps: bands.length - 1 });
  };

  // One colour per stretch of height: the cheapest way to more than one colour.
  const steps = stepsOf(s);
  const cuts = steps.length > 0 ? steps.slice(0, Math.min(2, others)) : [s.height / 2];
  byHeight("bands", cuts, [body, ...accents]);

  // All the colours from dark to light, in even stretches.
  if (colors.length > 2) {
    const sorted = [...colors].sort((a, b) => lab(a.color)[0] - lab(b.color)[0]);
    if (turn % 2 === 1) sorted.reverse();
    byHeight("fade", sorted.slice(1).map((_, i) => (s.height * (i + 1)) / sorted.length), sorted);
  }

  // The same painting twice is one idea.
  const seen = new Set<string>();
  return ideas.filter((idea) => {
    const key = JSON.stringify([idea.base, idea.fill.by === "shape" ? idea.fill.slots : idea.fill.bands]);
    return seen.has(key) ? false : seen.add(key);
  });
}

/** The filament an idea gives to a triangle of the mesh its shapes were worked out on, at a height. */
export function slotAt(idea: Idea, parts: Parts, tri: number, z: number): number {
  if (idea.fill.by === "shape") return idea.fill.slots[parts.labels[idea.fill.level][tri]!]!;
  return idea.fill.bands.find((b) => z < b.to)?.slot ?? idea.base;
}

/** An idea as paint for the whole mesh; support and seam paint already there stays. */
export function paintIdea(idea: Idea, mesh: MeshData, parts: Parts | null, before: ObjectPaint | undefined, orient: Turn, lift: number, layer: number): ObjectPaint | undefined {
  const count = mesh.indices.length / 3;
  const clean = withValues(before ?? EMPTY_PAINT, "color", new Uint8Array(count));
  let paint = clean;
  if (idea.fill.by === "shape" && parts) {
    const { level, slots } = idea.fill;
    const labels = parts.labels[level];
    paint = withValues(
      clean,
      "color",
      Uint8Array.from({ length: count }, (_, t) => {
        const slot = slots[labels[t]!]!;
        return slot === idea.base ? 0 : slot;
      }),
    );
  } else if (idea.fill.by === "height") {
    const { up, offset } = heightRow(orient, lift);
    const scale = Math.hypot(...up) || 1;
    for (const { from, to, slot } of idea.fill.bands) {
      if (slot === idea.base) continue;
      const stroke = new PaintStroke(mesh, paint, { color: slot });
      // A little inside its first layer, so the flat step it starts on keeps the colour below.
      stroke.band(new Uint32Array(count).keys(), up, offset, from + layer * 0.2, to + layer * 0.2, (layer * 2) / scale, false);
      paint = stroke.finish();
    }
  }
  return isEmptyPaint(paint) ? undefined : paint;
}
