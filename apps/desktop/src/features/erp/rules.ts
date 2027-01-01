import { plainName } from "../learn/prints";
import type { AppError } from "../slicer/types";
import type { CloudAceSlot, CloudJob, PrinterDetail, SlotMapping } from "../printer/cloudApi";
import { buildMapping, hexRgb, materialOf, type Feeds, type UsedFilament } from "../printer/mapping";
import type { ErpChange, ErpFilament, ErpJob, ErpPrinter, ErpReason, SharedPrinter } from "./api";

/** After this, nobody can say that the bed is still empty. */
export const PERSON_LASTS_MS = 20 * 60_000;
/** How long a printer may take to show a print it was sent. */
export const SHOWS_UP_MS = 3 * 60_000;
/** Farther than this, a color is another one. */
const SAME_COLOR = 40;

/** Few enough for the printers that cut long names, and the same print never has two. */
const idPart = (jobId: string) =>
  jobId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 6);

/** The name on the printer's screen: what it is, and which one. */
export function printName(job: ErpJob["dispatch"]): string {
  const words = job.title.replace(/[^\p{L}\p{N} -]+/gu, " ").replace(/\s+/g, " ").trim();
  return `${Array.from(words).slice(0, 24).join("").trim()} ${idPart(job.job_id)}`.trim();
}

export const isNamedFor = (name: string, jobId: string) => plainName(name).endsWith(idPart(jobId));

/** How the empty bed is assured by now. */
export function approvalNow(job: ErpJob, now: number): ErpJob["dispatch"]["approval"] {
  const { approval } = job.dispatch;
  return approval === "person" && now - job.receivedAt > PERSON_LASTS_MS ? "ask" : approval;
}

/** Nothing was ordered from the printer yet. */
export const isWaiting = (job: ErpJob) => !job.starting && ["accepted", "downloading", "bed_checking", "slicing"].includes(job.state);

export type Step = { do: "seen"; printerJob: number } | { do: "advance"; change: ErpChange };

/**
 * What the printer's job says about an ERP job that was ordered. `at` is the printer's
 * current or last job; `lastProgress` the last percentage seen of this one.
 */
export function follow(job: ErpJob, at: CloudJob | null, lastProgress: number | undefined, now: number): Step | null {
  if (job.printerJob === null) {
    if (!job.starting) return null;
    if (at && at.projectId !== job.jobBefore && isNamedFor(at.name, job.dispatch.job_id)) return { do: "seen", printerJob: at.projectId };
    return job.state !== "unsure" && now - job.changedAt > SHOWS_UP_MS ? { do: "advance", change: { state: "unsure" } } : null;
  }
  if (job.state !== "printing" && job.state !== "paused" && job.state !== "unsure") return null;
  const done: ErpChange = { state: "done", filaments: job.plan?.filaments ?? [], seconds: job.plan?.seconds };
  const to = (change: ErpChange): Step | null => (change.state === job.state ? null : { do: "advance", change });
  if (!at) return null;
  if (at.projectId !== job.printerJob) {
    // Another print took its place while nobody was looking.
    return to(lastProgress !== undefined && lastProgress >= 99 ? done : { state: "unsure" });
  }
  switch (at.state) {
    case "finished":
      return to({ ...done, seconds: at.elapsedMinutes ? at.elapsedMinutes * 60 : done.seconds });
    case "cancelled":
      return to({
        state: "failed",
        reason: at.reason ? "printer_error" : "person",
        note: at.reason ?? undefined,
        used_pct: Math.max(at.progress, lastProgress ?? 0),
        seconds: at.elapsedMinutes ? at.elapsedMinutes * 60 : undefined,
      });
    case "paused":
      return to({ state: "paused" });
    case "printing":
    case "preparing":
      return to({ state: "printing" });
    default:
      return null;
  }
}

const isRunning = (at: CloudJob | null): at is CloudJob => at !== null && (at.state === "printing" || at.state === "paused" || at.state === "preparing");

/** Whether it is on something, sent from here or not. */
export const isBusy = (detail: PrinterDetail, at: CloudJob | null) => detail.printer.busy || isRunning(at);

const hex = (color: readonly number[]) => `#${color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** A printer as the ERP sees it. Without a recent reading it is offline: an old "printing 42%" would mislead. */
export function report(shared: SharedPrinter, seen: { detail: PrinterDetail; job: CloudJob | null; proven: boolean } | null, jobs: readonly ErpJob[]): ErpPrinter {
  const base = { printer_id: shared.key, name: shared.name, model: shared.model, driver: shared.driver };
  if (!seen?.detail.printer.online) return { ...base, state: "offline", camera_ready: false, slots: [] };
  const { detail, job: at, proven } = seen;
  const running = isRunning(at) ? at : null;
  const mine = running && jobs.find((j) => j.dispatch.printer_id === shared.key && j.printerJob === running.projectId);
  const { nozzle, bed } = detail.temperatures;
  return {
    ...base,
    name: detail.printer.name || shared.name,
    state: detail.local?.alerts.some((a) => a.severity === 1) ? "error" : running?.state === "paused" ? "paused" : isBusy(detail, at) ? "printing" : "idle",
    camera_ready: proven,
    ...(mine ? { job_id: mine.dispatch.job_id } : {}),
    ...(running ? { progress_pct: Math.min(100, Math.max(0, running.progress)) } : {}),
    ...(running?.currentLayer != null ? { layer: Math.round(running.currentLayer) } : {}),
    ...(running?.totalLayers != null ? { total_layers: Math.round(running.totalLayers) } : {}),
    ...(nozzle !== null ? { nozzle_c: nozzle } : {}),
    ...(bed !== null ? { bed_c: bed } : {}),
    ...(running?.remainingMinutes != null ? { eta_seconds: Math.max(0, Math.round(running.remainingMinutes * 60)) } : {}),
    // People count the places from 1, and so does the screen of the printer.
    slots: detail.ace
      .flatMap((b) => b.slots)
      .slice(0, 64)
      .map((s) => ({ slot: s.index + 1, loaded: s.loaded, ...(s.loaded ? { material: s.material, color_hex: hex(s.color) } : {}) })),
  };
}

const material = (name: string) => materialOf(name) || name.trim().toUpperCase();

function distance(a: string, b: readonly number[]): number {
  const rgb = hexRgb(a);
  return rgb ? Math.hypot(rgb[0] - b[0]!, rgb[1] - b[1]!, rgb[2] - b[2]!) : Infinity;
}

export type Fed = { ok: true; mapping: SlotMapping[] } | { ok: false; why: "material" } | { ok: false; why: "missing"; what: { material: string; color: string; name?: string } };

/**
 * Which slot feeds each filament of the G-code, with nobody to ask: material and color have to
 * match, or it does not print. A part of one color takes the color the order asks for.
 */
export function feed(
  wanted: readonly ErpFilament[],
  used: UsedFilament[],
  plate: { materials: string[]; colors: string[] },
  slots: CloudAceSlot[],
  feeds: Feeds,
): Fed {
  const single = used.length === 1 && wanted.length === 1 ? wanted[0]! : null;
  const taken = new Map<number, number>();
  const closest = (kind: string, color: string, free: (s: CloudAceSlot) => boolean) =>
    slots
      .filter((s) => free(s) && material(s.material) === kind)
      .map((s) => ({ s, far: distance(color, s.color) }))
      .filter((x) => x.far <= SAME_COLOR)
      .sort((a, b) => a.far - b.far)[0]?.s;
  for (const { filament } of used) {
    const kind = material(plate.materials[filament] ?? "");
    // Sliced with the heat of another plastic.
    if (single && material(single.material) !== kind) return { ok: false, why: "material" };
    const color = single?.color_hex ?? plate.colors[filament] ?? "";
    const slot = closest(kind, color, (s) => ![...taken.values()].includes(s.index) && feeds(filament, s));
    if (!slot) return { ok: false, why: "missing", what: { material: kind, color, name: single?.color_name } };
    taken.set(filament, slot.index);
  }
  // A project drawn in other colors than the order asks for would print the wrong thing.
  for (const f of wanted) {
    const has = slots.some((s) => [...taken.values()].includes(s.index) && material(s.material) === material(f.material) && distance(f.color_hex, s.color) <= SAME_COLOR);
    if (!has) return { ok: false, why: "missing", what: { material: material(f.material), color: f.color_hex, name: f.color_name } };
  }
  const mapping = buildMapping(used, slots, Object.fromEntries(taken), plate.materials.map(material), feeds);
  return mapping ? { ok: true, mapping } : { ok: false, why: "material" };
}

/** Errors after which the print may have begun: only the printer knows. */
const MAYBE = new Set(["cloudNetwork", "cloudParse", "bambuOffline", "bambuUnconfirmed"]);

/** Whether a failed order surely did not begin. */
export const surelyNot = (error: AppError) => /^(cloud|bambu|bed|notBambu|readFailed|saveFailed)/.test(error.code) && !MAYBE.has(error.code);

/** Errors that go away by themselves, or once the person signs in again. */
export const isPassing = (error: AppError) => ["erpNetwork", "erpSignedOut", "accountNetwork", "accountSignedOut"].includes(error.code);

/** Why a refused order did not begin, in the ERP's words. */
export function reasonFor(error: AppError): ErpReason {
  if (error.code.startsWith("bed")) return "bed_uncertain";
  if (error.code === "bambuBusy" || error.detail === "busy") return "printer_busy";
  if (error.detail === "offline") return "printer_offline";
  if (error.code === "bambuSlot" || error.code === "bambuMaterial") return "no_filament";
  return "printer_error";
}

/** Nothing happens with it until someone here decides. */
export function needsPerson(job: ErpJob, view: { printers: { key: string }[] } | null, now: number): boolean {
  if (job.state === "unsure") return true;
  return isWaiting(job) && (approvalNow(job, now) === "ask" || !view?.printers.some((p) => p.key === job.dispatch.printer_id));
}
