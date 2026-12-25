/**
 * The real part a printer is printing: when a print is sent from here, its G-code
 * is kept per printer (Rust copies it into the app's data), with the job's name and
 * colors, so the panel can draw the very lines being printed.
 */

import { invoke } from "@tauri-apps/api/core";
import { decodeToolpaths } from "../slicer/api";
import { plainName } from "../learn/prints";
import type { PreviewPaths } from "../slicer/types";
import type { CloudJob } from "./cloudApi";

export interface KeptPart {
  name: string;
  /** The printer's last job before this one, to tell two prints with the same name apart. */
  jobBefore: number | null;
  /** CSS colors by tool number of the file. */
  colors: string[];
}

const KEY = "brixell.printer.liveParts";

function all(): Record<string, KeptPart> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, KeptPart>) : {};
  } catch {
    return {};
  }
}

/** Keeps the slice just sent; a failure only costs the drawing. */
export async function keepPart(printerId: number, gcode: string | undefined, part: KeptPart): Promise<void> {
  try {
    await invoke("keep_printing_gcode", { printerId, gcode: gcode ?? null });
    localStorage.setItem(KEY, JSON.stringify({ ...all(), [String(printerId)]: part }));
  } catch {
    // Outside the desktop app or storage blocked: the panel shows the printer's own picture.
  }
}

/** The kept part when it is the job running now. */
export function partOf(job: CloudJob): KeptPart | null {
  const part = all()[String(job.printerId)];
  return part && Array.isArray(part.colors) && job.projectId !== part.jobBefore && plainName(job.name) === plainName(part.name) ? part : null;
}

export async function loadPartPaths(printerId: number): Promise<PreviewPaths> {
  return decodeToolpaths(await invoke<ArrayBuffer>("printing_toolpaths", { printerId }));
}

/** Layer of the file the printer is on: the printer may count layers another way, so by share. */
export function printedLayer(job: Pick<CloudJob, "progress" | "currentLayer" | "totalLayers">, layers: number): number {
  if (layers <= 0) return 0;
  const share = job.currentLayer !== null && job.totalLayers ? job.currentLayer / job.totalLayers : job.progress / 100;
  return Math.max(0, Math.min(layers - 1, Math.round(share * layers) - 1));
}
