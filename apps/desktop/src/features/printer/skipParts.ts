import { invoke } from "@tauri-apps/api/core";

/** A part of the running print the printer can leave out. Mirrored from crates/core/src/gcode.rs. */
export interface PrintedPart {
  /** The printer's number for it. */
  id: number;
  name: string;
  /** Outline seen from above, mm on the plate. */
  outline: [number, number][];
}

/** The parts of what was sent from here; empty for a file from elsewhere or without marks. */
export const loadParts = (printerId: number) => invoke<PrintedPart[]>("printing_parts", { printerId });

/** What of the plate to draw (mm): the parts with some room around, never past the plate. */
export function plateView(parts: PrintedPart[], bed: [number, number]): { x: number; y: number; w: number; h: number } {
  const points = parts.flatMap((p) => p.outline);
  if (points.length === 0) return { x: 0, y: 0, w: bed[0], h: bed[1] };
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const room = Math.max(12, Math.max(x1 - x0, y1 - y0) * 0.15);
  const x = Math.max(0, Math.min(x0 - room, x0));
  const y = Math.max(0, Math.min(y0 - room, y0));
  return { x, y, w: Math.max(1, Math.min(bed[0], x1 + room) - x), h: Math.max(1, Math.min(bed[1], y1 + room) - y) };
}

/** The middle of an outline, where its number goes. */
export function middle(outline: [number, number][]): [number, number] {
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
