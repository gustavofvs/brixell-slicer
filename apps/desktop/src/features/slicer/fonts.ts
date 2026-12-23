import { api } from "./api";

/** Fonts most computers have, tried in order before the first one listed. */
const PREFERRED = ["Helvetica Neue", "Helvetica", "Arial", "Segoe UI", "Inter", "DejaVu Sans"];

let once: Promise<string[]> | null = null;

/** Fonts installed on this computer; read once. */
export const loadFonts = (): Promise<string[]> => (once ??= api.fontFamilies().catch(() => []));

export const defaultFont = (fonts: string[]): string => PREFERRED.find((f) => fonts.includes(f)) ?? fonts[0] ?? "sans-serif";
