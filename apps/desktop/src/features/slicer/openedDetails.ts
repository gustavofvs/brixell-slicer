/** What a 3MF of another slicer told about its parts (filaments, paint, attached parts), put into the plate's terms. */
import { hexRgb, materialOf } from "../printer/mapping";
import type { AskedColor } from "./colorSlots";
import { EMPTY_PAINT, isEmptyPaint, PAINT_CHANNELS, type FinePaint, type ObjectPaint, type PaintTree } from "./paint";
import { allPlates, MAX_SLOTS, severalFilaments, SLOT_COLORS, type AceSlot, type ObjectVolume, type PlateObject, type SlicerState } from "./state";
import type { ModelInfo, OpenedDetails, OpenResult } from "./types";

/** Which slot of the plate prints a slot of a file. */
export type SlotMap = (path: string, slot: number) => number;

export interface SlotPlan {
  of: SlotMap;
  /** False leaves the colours of the file out. */
  colors: boolean;
  /** The plate's slots once the file's colours are in, when they change. */
  slots?: AceSlot[];
  /** Colours to ask the place of, on a printer that reads its spools. */
  ask?: AskedColor[];
}

const inTree = (tree: PaintTree, see: (slot: number) => void): void => {
  if (typeof tree !== "number") tree.forEach((t) => inTree(t, see));
  else if (tree > 0) see(tree);
};

/** Slots a part prints with, in its file's count. */
function slotsIn(d: OpenedDetails): Set<number> {
  const used = new Set([d.filament]);
  for (const [, tree] of d.paint.color) inTree(tree, (slot) => used.add(slot));
  for (const v of d.volumes) if (v.filament > 0 && (v.kind === "part" || v.kind === "modifier")) used.add(v.filament);
  return used;
}

/** How far two colours are, 0 the same. */
function apart(a: string, b: string): number {
  const [x, y] = [hexRgb(a), hexRgb(b)];
  return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : Infinity;
}

/** Closer than this, two spools have the same colour. */
const SAME_COLOR = 40;

/** For parts in one colour: the slot that already has it, or the first one, which then takes it. */
export function planOneColor({ slots }: Pick<SlicerState, "slots">, color: string): SlotPlan {
  const near = slots.map((s, i) => ({ i, d: apart(s.color, color) })).sort((a, b) => a.d - b.d)[0];
  if (near && near.d <= SAME_COLOR) return { of: () => near.i + 1, colors: false };
  return { of: () => 1, colors: false, slots: slots.map((s, i) => (i === 0 ? { ...s, color } : s)) };
}

/** Finds a slot for every colour the files print with. */
export function planSlots(state: SlicerState, { models, details, filaments }: Pick<OpenResult, "models" | "details" | "filaments">): SlotPlan {
  const pathOf = new Map(models.map((m) => [m.id, m.source]));
  const wanted: { color: string; material: string }[] = [];
  const keys = new Map<string, number>();
  for (const d of details) {
    const path = pathOf.get(d.id)!;
    for (const slot of [...slotsIn(d)].sort((a, b) => a - b)) {
      if (keys.has(`${slot} ${path}`)) continue;
      const own = filaments[path]?.[slot - 1];
      const color = (own?.color ?? SLOT_COLORS[(slot - 1) % SLOT_COLORS.length]!).toLowerCase();
      const material = own?.material ?? "";
      const same = wanted.findIndex((w) => w.color === color && w.material === material);
      keys.set(`${slot} ${path}`, same >= 0 ? same : wanted.push({ color, material }) - 1);
    }
  }
  const several = severalFilaments(state);
  // In one colour, it prints with the plate's first filament, whatever that is.
  if (!several || wanted.length < 2) return { of: () => 1, colors: false };

  const { setup, slots } = state;
  const material = (name: string) => setup?.filaments.find((f) => f.name === name)?.material.toUpperCase() ?? materialOf(name);
  // The author's material only matters when the file mixes several: otherwise it prints in what this person uses.
  const mixed = new Set(wanted.map((w) => w.material)).size > 1;
  const main = slots[0]?.filament ?? setup?.defaultFilament ?? "";
  const profileFor = (want: string) => {
    if (!mixed || !want || material(main) === want.toUpperCase()) return main;
    const has = (name: string) => material(name) === want.toUpperCase();
    return slots.find((s) => has(s.filament))?.filament ?? setup?.filaments.find((f) => has(f.name))?.name ?? main;
  };

  const empty = allPlates(state).every((p) => p.length === 0);
  const next: AceSlot[] = empty ? [] : [...slots];
  const taken = new Set<number>();
  const places = wanted.map((w) => {
    const filament = profileFor(w.material);
    const near = (ok: (i: number) => boolean) => next.map((s, i) => ({ i, d: apart(s.color, w.color) })).filter((s) => ok(s.i)).sort((a, b) => a.d - b.d)[0];
    const same = near((i) => !taken.has(i) && material(next[i]!.filament) === material(filament));
    const place = !empty && same && same.d <= SAME_COLOR ? same.i : next.length < MAX_SLOTS ? next.push({ filament, color: w.color }) - 1 : (near(() => true)?.i ?? 0);
    taken.add(place);
    return place + 1;
  });
  const asked = next.length;
  if (empty) next.push(...slots.slice(asked));
  const changed = next.length !== slots.length || next.some((s, i) => s !== slots[i]);
  return {
    of: (path, slot) => places[keys.get(`${slot} ${path}`) ?? 0] ?? 1,
    colors: true,
    ...(changed ? { slots: next } : {}),
    ...(empty && setup?.machine.multiMaterial ? { ask: next.slice(0, asked) } : {}),
  };
}

function paintOf(d: OpenedDetails, slot: (slot: number) => number, colors: boolean): ObjectPaint | undefined {
  const paint: ObjectPaint = { ...EMPTY_PAINT, supportEnforce: [], supportBlock: [], seamEnforce: [], seamBlock: [], colors: [] };
  const fine: FinePaint = {};
  const moved = (tree: PaintTree): PaintTree => (typeof tree === "number" ? (tree > 0 ? slot(tree) : 0) : (tree.map(moved) as PaintTree));
  for (const channel of PAINT_CHANNELS) {
    if (channel === "color" && !colors) continue;
    for (const [tri, raw] of d.paint[channel]) {
      const tree = channel === "color" ? moved(raw) : raw;
      if (typeof tree !== "number") (fine[channel] ??= {})[tri] = tree;
      else if (tree === 0) continue;
      else if (channel === "color") paint.colors.push([tri, tree]);
      else if (channel === "fuzzy") (paint.fuzzy ??= []).push(tri);
      else if (channel === "support") (tree === 1 ? paint.supportEnforce : paint.supportBlock).push(tri);
      else (tree === 1 ? paint.seamEnforce : paint.seamBlock).push(tri);
    }
  }
  if (Object.keys(fine).length > 0) paint.fine = fine;
  return isEmptyPaint(paint) ? undefined : paint;
}

const center = ({ report: { bounds: b } }: ModelInfo) => [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2] as const;

/** What a part brings to the plate from its file. */
export function broughtBy(model: ModelInfo, details: OpenedDetails | undefined, plan: SlotPlan): Pick<PlateObject, "filament" | "paint" | "settings" | "volumes"> {
  if (!details) return { filament: 1 };
  const slot = (s: number) => plan.of(model.source, s);
  const filament = slot(details.filament);
  const paint = paintOf(details, slot, plan.colors);
  const at = center(model);
  const volumes = details.volumes.map((v): ObjectVolume => {
    const c = center(v.model);
    const own = plan.colors && v.filament > 0 && (v.kind === "part" || v.kind === "modifier") ? slot(v.filament) : filament;
    return {
      ...v.model,
      kind: v.kind,
      offset: [c[0] - at[0], c[1] - at[1], c[2] - at[2]],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      settings: v.settings,
      ...(own === filament ? {} : { filament: own }),
    };
  });
  return {
    filament,
    ...(paint ? { paint } : {}),
    ...(Object.keys(details.settings).length > 0 ? { settings: details.settings } : {}),
    ...(volumes.length > 0 ? { volumes } : {}),
  };
}
