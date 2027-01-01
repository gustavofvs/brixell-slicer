/** Personalized pieces made from a name ("Make it now"): what can be chosen, and what was chosen last time. */
import { useSyncExternalStore } from "react";
import type { MakerKind, MakerOptions } from "../slicer/types";

export const MAKER_KINDS = ["secret", "keychain", "deskSign", "doorSign", "cakeTopper", "medal", "trophy"] as const satisfies readonly MakerKind[];

/** Longest side in mm (the height of a trophy); the limits are the ones of `MakerKind::sizes` in crates/mesh. */
export const MAKER_SIZES: Record<MakerKind, { min: number; max: number; start: number }> = {
  secret: { min: 48, max: 90, start: 58 },
  keychain: { min: 40, max: 120, start: 70 },
  deskSign: { min: 80, max: 210, start: 150 },
  doorSign: { min: 80, max: 210, start: 160 },
  cakeTopper: { min: 80, max: 200, start: 130 },
  medal: { min: 40, max: 100, start: 65 },
  trophy: { min: 100, max: 210, start: 150 },
};

/** Fonts that come with the app, as `MAKER_FONTS` in crates/mesh names them. */
export const MAKER_FONTS = ["Fredoka", "Lilita One", "Titan One", "Baloo 2", "Archivo Black", "Anton", "Bungee", "Pacifico"] as const;
export type MakerFont = (typeof MAKER_FONTS)[number];

/** The same font for the screen (see fonts.css). */
export const screenFont = (font: MakerFont) => `"Maker ${font}", sans-serif`;

export const MAKER_COLORS = {
  white: "#f4f4f2",
  black: "#1b1b1f",
  gray: "#8d939c",
  red: "#d22f27",
  orange: "#f2711c",
  yellow: "#f6c21c",
  green: "#2f9e44",
  blue: "#1f5fd0",
  purple: "#7a3fc4",
  pink: "#e8589a",
  gold: "#c9a13b",
} as const;
export type MakerColor = keyof typeof MAKER_COLORS;

/** More names than this at once would take longer to prepare than a person waits. */
export const MAX_NAMES = 60;
export const MAX_NAME = 80;

export interface PieceColors {
  base: string;
  letters: string;
}

/** What stays from one piece to the next. Names don't: they are someone's. */
export interface MakerTaste {
  kind: MakerKind;
  font: MakerFont;
  colors: PieceColors;
  sizes: Partial<Record<MakerKind, number>>;
  holes: boolean;
}

export const FIRST_TASTE: MakerTaste = {
  kind: "secret",
  font: "Lilita One",
  colors: { base: MAKER_COLORS.blue, letters: MAKER_COLORS.white },
  sizes: {},
  holes: true,
};

const KEY = "brixell.maker";
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

export function clampSize(kind: MakerKind, size: number): number {
  const { min, max } = MAKER_SIZES[kind];
  return Math.min(max, Math.max(min, Math.round(size)));
}

export function loadTaste(): MakerTaste {
  let saved: Partial<MakerTaste> | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<MakerTaste> | null;
  } catch {
    // Damaged or blocked: start from the first choices.
  }
  if (!saved || typeof saved !== "object") return FIRST_TASTE;
  const sizes = Object.fromEntries(
    MAKER_KINDS.flatMap((k) => {
      const size = saved.sizes?.[k];
      return typeof size === "number" && Number.isFinite(size) ? [[k, clampSize(k, size)]] : [];
    }),
  );
  const c = saved.colors;
  return {
    kind: MAKER_KINDS.find((k) => k === saved.kind) ?? FIRST_TASTE.kind,
    font: MAKER_FONTS.find((f) => f === saved.font) ?? FIRST_TASTE.font,
    colors: isHex(c?.base) && isHex(c.letters) ? { base: c.base, letters: c.letters } : FIRST_TASTE.colors,
    sizes,
    holes: saved.holes !== false,
  };
}

export function saveTaste(taste: MakerTaste) {
  try {
    localStorage.setItem(KEY, JSON.stringify(taste));
  } catch {
    // Storage blocked: the next piece starts from the first choices.
  }
}

export const sizeOf = (taste: MakerTaste) => taste.sizes[taste.kind] ?? MAKER_SIZES[taste.kind].start;

/** One name, or one per line; empty lines don't count. */
export function namesIn(text: string, several: boolean): string[] {
  const names = several ? text.split("\n") : [text.replaceAll("\n", " ")];
  return names.map((n) => n.trim().slice(0, MAX_NAME)).filter(Boolean);
}

export const optionsFor = (taste: MakerTaste, text: string, second: string): MakerOptions => ({
  kind: taste.kind,
  text,
  second: second.trim(),
  font: taste.font,
  size: sizeOf(taste),
  holes: taste.holes,
});

let open = false;
const listeners = new Set<() => void>();
function set(next: boolean) {
  open = next;
  for (const l of listeners) l();
}
export const openMaker = () => set(true);
export const closeMaker = () => set(false);
export function useMakerOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
}
