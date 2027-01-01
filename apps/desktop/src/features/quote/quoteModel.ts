import { useSyncExternalStore } from "react";
import { t } from "@/i18n";
import { toPayable } from "@/lib/currency";
import { formatList, formatMoney, formatNumber } from "@/lib/format";
import { getLocale } from "@/lib/locale";
import { MAKER_COLORS, type MakerColor } from "../maker/makerModel";
import { bedOf, partsOnPlate } from "../slicer/geometry";
import { lab } from "../slicer/painting/suggest";
import { projectTotals } from "../slicer/plateTotals";
import { allPlates, allSlices, colorsOf, usedSlots, type ColorChange, type PlateObject, type SlicerState } from "../slicer/state";

/** How the person sells. Kept for the next quote. */
export interface QuoteTaste {
  shop: string;
  /** The logo as a small data URL, or nothing. */
  logo: string | null;
  /** Work on each piece: taking it off, cleaning, painting. */
  labour: number;
  /** Box and wrapping, once per order. */
  packaging: number;
  /** Over what it costs: 100 doubles the cost. */
  profit: number;
  /** How long the printer works in a day. */
  hoursPerDay: number;
  /** Days over the printing ones: drying, packing, a print that fails. */
  slackDays: number;
  validDays: number;
  note: string;
  /** The person looked at the costs and said they are right. */
  costsChecked: boolean;
}

const KEY = "brixell.quote";
const START: QuoteTaste = { shop: "", logo: null, labour: 0, packaging: 0, profit: 100, hoursPerDay: 12, slackDays: 2, validDays: 7, note: "", costsChecked: false };

export function loadTaste(): QuoteTaste {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    const same = Object.entries(START).filter(([k, v]) => {
      const was = saved[k];
      if (k === "logo") return typeof was === "string" && was.startsWith("data:image/");
      return typeof was === typeof v && (typeof was !== "number" || (Number.isFinite(was) && was >= 0));
    });
    const taste = { ...START, ...Object.fromEntries(same.map(([k]) => [k, saved[k]])) };
    return { ...taste, hoursPerDay: Math.min(24, Math.max(1, taste.hoursPerDay)) };
  } catch {
    return START;
  }
}

export function saveTaste(taste: QuoteTaste): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(taste));
  } catch {
    // Storage full or blocked: the quote still works, and starts over next time.
  }
}

/** What one round of printing makes, and what it takes. */
export interface Batch {
  /** The parts to photograph, with the plate each one is on. */
  parts: { object: PlateObject; plate: number }[];
  /** Filament changes by height, by plate. */
  colorChanges: ColorChange[][];
  name: string;
  /** Equal pieces a round makes; 1 when the pieces differ and sell together. */
  made: number;
  /** Pieces sold as one: more than one when they differ. */
  perSet: number;
  /** Width, depth and height in mm: of the piece, or of the largest one. */
  size: [number, number, number];
  /** Filament slots, from 1. */
  slots: number[];
  cost: number;
  seconds: number;
  /** Plates with parts that are not sliced, so not in the sum. */
  plates: { ready: number; all: number };
}

const cleanName = (name: string) =>
  name
    .replace(/\.(stl|3mf|obj|amf|svg|step|stp)$/i, "")
    .replace(/[_\s]+/g, " ")
    .trim();

const sizeOf = ({ footprint: f }: PlateObject): [number, number, number] => [f.maxX - f.minX, f.maxY - f.minY, f.height];
const same = (a: PlateObject, b: PlateObject) => {
  const [p, q] = [sizeOf(a), sizeOf(b)].map((s) => [Math.min(s[0], s[1]), Math.max(s[0], s[1]), s[2]]);
  return cleanName(a.name) === cleanName(b.name) && a.report.triangleCount === b.report.triangleCount && p!.every((v, i) => Math.abs(v - q![i]!) < 0.5);
};

/** The plates that are sliced, as something to sell; null when there is none. */
export function batchOf(s: SlicerState): Batch | null {
  const totals = projectTotals(s);
  const plates = allPlates(s);
  const slices = allSlices(s);
  const ready = totals.rows.filter((r) => r.status === "ready").map((r) => r.plate);
  const parts = ready.flatMap((plate) => {
    const objects = plates[plate] ?? [];
    const out = new Set(s.setup ? partsOnPlate(objects, bedOf(s.setup.machine), s.setup.machine.maxHeight).outside : []);
    return objects.filter((o) => o.printable !== false && !out.has(o)).map((object) => ({ object, plate }));
  });
  const first = parts[0]?.object;
  if (!first) return null;
  const equal = parts.every((p) => same(first, p.object));
  const volume = (o: PlateObject) => sizeOf(o).reduce((a, b) => a * b, 1);
  const largest = parts.reduce((big, { object }) => (volume(object) > volume(big) ? object : big), first);
  const colorChanges = plates.map((_, i) => (slices[i] ? colorsOf(slices[i]) : []));
  const slots = new Set(ready.flatMap((plate) => usedSlots(parts.filter((p) => p.plate === plate).map((p) => p.object), colorChanges[plate])));
  return {
    parts,
    colorChanges,
    name: equal ? cleanName(first.name) : t.quote.setName(parts.length),
    made: equal ? parts.length : 1,
    perSet: equal ? 1 : parts.length,
    size: sizeOf(largest),
    slots: [...slots].sort((a, b) => a - b),
    cost: totals.cost,
    seconds: totals.seconds,
    plates: { ready: totals.ready, all: totals.rows.length },
  };
}

export interface Account {
  /** What printing the whole order costs. */
  printing: number;
  labour: number;
  packaging: number;
  cost: number;
  profit: number;
  /** What to ask for the whole order. */
  price: number;
}

/** The price of an order: what it costs, and the profit over that. */
export function accountOf(batch: Pick<Batch, "cost" | "made" | "perSet">, quantity: number, taste: Pick<QuoteTaste, "labour" | "packaging" | "profit">): Account {
  const printing = toPayable((batch.cost / batch.made) * quantity);
  const labour = toPayable(taste.labour * quantity * batch.perSet);
  const { packaging } = taste;
  const cost = toPayable(printing + labour + packaging);
  const price = toPayable(cost * (1 + taste.profit / 100));
  return { printing, labour, packaging, cost, profit: toPayable(price - cost), price };
}

/** Days until the order is ready: the ones the printer needs, and the slack. */
export function daysFor(batch: Pick<Batch, "seconds" | "made">, quantity: number, { hoursPerDay, slackDays }: Pick<QuoteTaste, "hoursPerDay" | "slackDays">): number {
  const hours = ((batch.seconds / 3600) * quantity) / batch.made;
  // A hair over a whole day is not another day.
  return Math.max(1, Math.ceil(hours / hoursPerDay - 1e-9)) + slackDays;
}

/** The color name closest to a filament's color. */
export function colorName(hex: string): MakerColor {
  const at = lab(hex);
  const far = (name: MakerColor) => Math.hypot(...lab(MAKER_COLORS[name]).map((v, i) => v - at[i]!));
  return (Object.keys(MAKER_COLORS) as MakerColor[]).reduce((best, name) => (far(name) < far(best) ? name : best));
}

export const colorNames = (colors: readonly string[]): string => formatList([...new Set(colors.map((c) => t.maker.colorNames[colorName(c)]))]);

/** "5.8 × 5.8 × 0.5 cm": what a buyer measures with. */
export function sizeText(size: Batch["size"]): string {
  const cm = (mm: number) => formatNumber(Math.max(0.1, mm / 10), 1);
  return t.quote.cm(cm(size[0]), cm(size[1]), cm(size[2]));
}

export function validUntil(days: number, from = new Date()): string {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "long", year: "numeric" }).format(date);
}

/** What goes to the buyer. Nothing here tells what it cost. */
export interface QuoteCard {
  name: string;
  size: string;
  material: string;
  colors: string;
  /** The filaments' own colors, as #rrggbb. */
  swatches: string[];
  /** "3 pieces". */
  amount: string;
  price: string;
  /** The price of each one, when there are several. */
  each: string | null;
  ready: string;
  valid: string;
  note: string;
  shop: string;
  logo: string | null;
}

export function cardOf(
  batch: Pick<Batch, "perSet">,
  order: { name: string; size: string; material: string; colors: string; swatches: string[]; quantity: number; price: number; days: number },
  taste: Pick<QuoteTaste, "validDays" | "note" | "shop" | "logo">,
): QuoteCard {
  const { name, size, material, colors, swatches, quantity, price, days } = order;
  return {
    name: name.trim(),
    size,
    material,
    colors: colors.trim(),
    swatches,
    amount: t.quote.pieces(quantity * batch.perSet),
    price: formatMoney(price),
    each: quantity > 1 ? (batch.perSet > 1 ? t.quote.eachSet : t.quote.each)(formatMoney(price / quantity)) : null,
    ready: t.quote.days(days),
    valid: t.quote.validUntil(validUntil(taste.validDays)),
    note: taste.note.trim(),
    shop: taste.shop.trim(),
    logo: taste.logo,
  };
}

/** The same quote in words, for whoever prefers a message. The stars are bold in WhatsApp. */
export function messageOf(card: QuoteCard): string {
  const q = t.quote.message;
  const line = (label: string, value: string) => (value ? `${label}: ${value}` : "");
  return [
    card.name && `*${card.name}*`,
    line(q.size, card.size),
    line(q.material, card.material),
    line(q.colors, card.colors),
    line(q.amount, card.amount),
    line(q.price, card.each ? `*${card.price}* (${card.each})` : `*${card.price}*`),
    line(q.ready, `${card.ready} ${t.quote.afterYes}`),
    card.valid,
    card.note,
    card.shop,
  ]
    .filter(Boolean)
    .join("\n");
}

let open = false;
const listeners = new Set<() => void>();
function set(next: boolean) {
  open = next;
  for (const l of listeners) l();
}
export const openQuote = () => set(true);
export const closeQuote = () => set(false);
export function useQuoteOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
}
