/**
 * The filament changes of a print sent from this app, kept while it runs: the
 * cloud says the layer and the slot in use, but not how many changes there are.
 */

import { plainName } from "../learn/prints";
import type { FilamentSwap } from "../slicer/types";
import type { CloudJob, PrinterDetail } from "./cloudApi";

export interface PlanColor {
  /** CSS color. */
  color: string;
  /** ACE slot that feeds it, across every box, from 0; null when it is loaded by hand. */
  slot: number | null;
}

export interface ColorPlan {
  name: string;
  /** The printer's last job before this one, to tell two prints with the same name apart. */
  jobBefore: number | null;
  /** The person swaps the spools: the printer stops and waits. */
  byHand: boolean;
  /** Layers of the file, and its time in seconds. */
  layers: number;
  seconds: number;
  changes: Pick<FilamentSwap, "layer" | "to" | "seconds">[];
  /** By filament number, from 1. */
  colors: Record<number, PlanColor>;
}

export interface ColorProgress {
  done: number;
  total: number;
  /** Worked out from the time, because the printer counts its layers in another way. */
  approximate: boolean;
  /** `waiting`: stopped for the person to swap the spool. `changing`: the ACE is at it. */
  now: "waiting" | "changing" | null;
  next: { filament: number; color: string; layer: number; inSeconds: number | null } | null;
}

const KEY = "brixell.printer.colorPlans";

function all(): Record<string, ColorPlan> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ColorPlan>) : {};
  } catch {
    return {};
  }
}

/** Remembers the changes of what was just sent; null when it has none. */
export function keepColorPlan(printerId: number, plan: ColorPlan | null): void {
  try {
    const plans = all();
    if (plan && plan.changes.length > 0) plans[String(printerId)] = plan;
    else delete plans[String(printerId)];
    localStorage.setItem(KEY, JSON.stringify(plans));
  } catch {
    // Storage blocked or full: this print goes without the count.
  }
}

/** The plan of the job on the printer, or null when it was not sent from here. */
export function colorPlanOf(job: CloudJob): ColorPlan | null {
  const plan = all()[String(job.printerId)];
  return plan && Array.isArray(plan.changes) && job.projectId !== plan.jobBefore && plainName(job.name) === plainName(plan.name) ? plan : null;
}

/** Jobs whose slot in use the cloud did tell: only then does "no slot" mean that it is changing. */
const told = new Set<number>();

/** The slot feeding now, across every box; null when the cloud says none. */
function slotInUse(detail: PrinterDetail): number | null {
  for (const [box, b] of detail.ace.entries()) if (b.loadedSlot !== null && b.loadedSlot >= 0) return box * 4 + b.loadedSlot;
  return null;
}

/** Where the print is among its filament changes. */
export function colorProgress(plan: ColorPlan, job: CloudJob, detail: PrinterDetail): ColorProgress {
  const total = plan.changes.length;
  const elapsed = (job.progress / 100) * plan.seconds;
  const byLayer = job.currentLayer !== null && job.totalLayers === plan.layers;
  const slot = plan.byHand ? null : slotInUse(detail);
  if (slot !== null) told.add(job.projectId);

  let done: number;
  let here = 0;
  if (job.state === "preparing") done = 0;
  else if (byLayer) {
    // The printer counts from 1.
    const layer = Math.max(0, job.currentLayer! - 1);
    done = plan.changes.filter((c) => c.layer < layer).length;
    const inLayer = plan.changes.slice(done).filter((c) => c.layer === layer);
    here = inLayer.length;
    // Inside the layer, the slot in use tells how far it went.
    done += inLayer.map((c) => slot !== null && plan.colors[c.to]?.slot === slot).lastIndexOf(true) + 1;
  } else done = plan.changes.filter((c) => c.seconds <= elapsed).length;

  const next = plan.changes[done];
  let now: ColorProgress["now"] = null;
  if (plan.byHand) {
    if (job.state === "paused" && here > 0) now = "waiting";
  } else if (job.state === "printing" && slot === null && next && told.has(job.projectId)) now = "changing";

  const left = next ? next.seconds - elapsed : 0;
  return {
    done,
    total,
    approximate: !byLayer && job.state !== "preparing",
    now,
    next: next
      ? { filament: next.to, color: plan.colors[next.to]?.color ?? "transparent", layer: next.layer + 1, inSeconds: left > 0 && job.state !== "preparing" ? left : null }
      : null,
  };
}
