import counts from "./brixColors.json";
import { EMPTY_PAINT, type ObjectPaint } from "./paint";

/** White body, blue base and nozzle, dark screen: the mascot's own colours. */
const WANTED = { body: [236, 238, 242], base: [23, 71, 201], screen: [11, 15, 26] } as const;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);

/** More than any difference of colour: PLA and PETG in one part come apart. */
const MIXED = 1e7;

/**
 * The loaded filament (from 1) for each piece, as close to the mascot as they allow and all
 * different when there are enough. Of one material whenever that is possible.
 */
export function brixSlots(colors: string[], materials: (string | undefined)[] = []): { body: number; base: number; screen: number } {
  const loaded = colors.map(rgb);
  const miss = (part: keyof typeof WANTED, slot: number) => WANTED[part].reduce((sum, v, i) => sum + (v - (loaded[slot]?.[i] ?? 0)) ** 2, 0);
  let best = { body: 1, base: 1, screen: 1 };
  let least = Infinity;
  for (let body = 0; body < loaded.length; body++) {
    for (let base = 0; base < loaded.length; base++) {
      for (let screen = 0; screen < loaded.length; screen++) {
        if (new Set([body, base, screen]).size < Math.min(3, loaded.length)) continue;
        const total = miss("body", body) + miss("base", base) + miss("screen", screen) + MIXED * (new Set([body, base, screen].map((s) => materials[s])).size - 1);
        if (total >= least) continue;
        least = total;
        best = { body: body + 1, base: base + 1, screen: screen + 1 };
      }
    }
  }
  return best;
}

/** Filament and paint of the Brix in colours. Its triangles come sorted: body, base, screen. */
export function brixPaint(colors: string[], materials?: (string | undefined)[]): { filament: number; paint: ObjectPaint } {
  const slots = brixSlots(colors, materials);
  const painted: [number, number][] = [];
  const range = (from: number, count: number, slot: number) => {
    if (slot !== slots.body) for (let t = from; t < from + count; t++) painted.push([t, slot]);
  };
  range(counts.body, counts.base, slots.base);
  range(counts.body + counts.base, counts.screen, slots.screen);
  return { filament: slots.body, paint: { ...EMPTY_PAINT, colors: painted } };
}
