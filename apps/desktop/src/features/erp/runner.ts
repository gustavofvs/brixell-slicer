import { t } from "@/i18n";
import { bambuApi, isBambu } from "../printer/bambuApi";
import { errorText } from "../printer/cloudErrorText";
import type { CloudJob, PrinterDetail, SlotMapping } from "../printer/cloudApi";
import { feedsNozzle, loadedSlots, materialOf, usedFilaments } from "../printer/mapping";
import { settleJob } from "../printer/prepStages";
import { printerApi } from "../printer/printerApi";
import { sendPlate } from "../printer/send/sendPlate";
import { bedApi, type BedStatus } from "../printer/workbench/bedApi";
import { loadSpoolInventory } from "../printer/workbench/filamentTracker";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import type { AppError } from "../slicer/types";
import { erpApi, erpNow, isOver, loadJobs, setBusy, setProgress, type Dispatch, type ErpChange, type ErpCommand, type ErpJob, type ErpPlan, type ErpReason, type SharedPrinter } from "./api";
import { prepare, type Prepared } from "./prepare";
import { approvalNow, feed, follow, isBusy, isPassing, isWaiting, printName, reasonFor, report, surelyNot } from "./rules";

const TICK_MS = 5_000;
/** How often a printer is asked, with something going on and without. */
const ACTIVE_MS = 10_000;
const IDLE_MS = 30_000;
/** A reading older than this says nothing about now. */
const FRESH_MS = 90_000;
/** A printer may drop off the network for a moment. */
const OFFLINE_MS = 2 * 60_000;
/** Before trying again what the internet interrupted. */
const RETRY_MS = 30_000;

interface Seen {
  detail: PrinterDetail;
  job: CloudJob | null;
  proven: boolean;
  at: number;
}

/** What only the window can do. */
export interface Eyes {
  /** Looks at the plate through the camera. Not sure is no. */
  checkBed: (printer: PrinterDetail) => Promise<BedStatus>;
}

/** Why a job does not go on, told to the ERP and to whoever looks here. */
class Refusal extends Error {
  constructor(
    readonly reason: ErpReason,
    readonly note?: string,
  ) {
    super(reason);
  }
}

/** What a sliced job takes, in the ERP's filaments when they are the same number. */
export function planOf(job: ErpJob["dispatch"], prepared: Prepared): ErpPlan {
  const { printSeconds, gramsPerFilament } = prepared.result.summary;
  const used = usedFilaments(gramsPerFilament);
  const total = used.reduce((sum, u) => sum + u.grams, 0);
  const asked = job.filaments.reduce((sum, f) => sum + f.grams, 0);
  // The ERP knows which spool is which; the slice knows how much. Shared out as the order expected.
  const filaments = job.filaments.map((f) => ({
    filament_id: f.filament_id,
    grams: Math.round((asked > 0 ? (total * f.grams) / asked : total / job.filaments.length) * 10) / 10,
  }));
  return { seconds: Math.max(0, Math.round(printSeconds)), filaments };
}

/** What a person reads about an error, whoever made it. */
export function troubleText(e: AppError): string {
  return /^(cloud|bambu|bed)/.test(e.code) ? errorText(e) : errorMessage(e);
}

/** Strict: with nobody to ask, a filament that does not match is a part that goes to the bin. */
function fedBy(job: Dispatch, prepared: Prepared, detail: PrinterDetail): SlotMapping[] {
  const wanted = job.filaments;
  const used = usedFilaments(prepared.result.summary.gramsPerFilament);
  if (detail.ace.length === 0) {
    // No box to tell what is loaded. Whoever said the bed is empty was there and saw the spool.
    if (used.length === 1 && job.approval === "person") return [];
    throw new Refusal("no_filament", t.erp.notes.noBox);
  }
  const plate = { materials: prepared.materials.map((m) => materialOf(m) || m), colors: prepared.colors };
  const fed = feed(wanted, used, plate, loadedSlots(detail), feedsNozzle(detail.ace, prepared.nozzles));
  if (!fed.ok) {
    if (fed.why === "material") throw new Refusal("file_broken", t.erp.notes.otherMaterial(wanted.map((f) => f.material).join(", ")));
    throw new Refusal("no_filament", t.erp.notes.missing(fed.what.material, fed.what.name || fed.what.color));
  }
  const spools = loadSpoolInventory(detail.printer.id);
  for (const m of fed.mapping) {
    const spool = spools[String(m.slot)];
    if (spool && spool.remainingGrams < m.grams) throw new Refusal("not_enough", t.erp.notes.notEnough(m.slot + 1, Math.ceil(m.grams), Math.max(0, Math.floor(spool.remainingGrams))));
  }
  return fed.mapping;
}

/** What is missing in the printer for this order, in words for who is about to print it. */
export function missingIn(job: Dispatch, prepared: Prepared, detail: PrinterDetail): string | null {
  // Without a box the person sees the spool; the printer does not.
  if (detail.ace.length === 0) return null;
  try {
    fedBy(job, prepared, detail);
    return null;
  } catch (e) {
    return e instanceof Refusal ? (e.note ?? null) : null;
  }
}

/** Follows the printers the ERP may use, and prints by itself what it was allowed to. */
export class ErpRunner {
  private readonly seen = new Map<number, Seen>();
  private readonly askedAt = new Map<number, number>();
  private readonly offlineSince = new Map<number, number>();
  private readonly lastProgress = new Map<string, number>();
  private readonly retryAt = new Map<string, number>();
  /** Printers getting a job right now. */
  private readonly working = new Set<number>();
  private ticking = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly eyes: Eyes,
    private readonly now: () => number = Date.now,
  ) {}

  start(): () => void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
    return () => {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    };
  }

  async tick(): Promise<void> {
    const { view, jobs } = erpNow();
    const open = jobs.filter((j) => !isOver(j.state));
    // Turned off, it still sees to the end what is on a printer.
    const ordered = open.filter((j) => !isWaiting(j));
    if (this.ticking || !view || (!view.on && ordered.length === 0)) return;
    this.ticking = true;
    try {
      await Promise.all(
        view.printers.map(async (printer) => {
          const mine = open.filter((j) => j.dispatch.printer_id === printer.key);
          if (!view.on && mine.length === 0) return;
          await this.look(printer, mine.length > 0);
          await this.followAll(printer, mine);
        }),
      );
      for (const job of ordered) {
        // Its printer is no longer shared, so there is nobody to ask.
        if (job.state !== "unsure" && !view.printers.some((p) => p.key === job.dispatch.printer_id)) await this.advance(job, { state: "unsure" });
      }
      if (!view.on) return;
      const now = erpNow();
      await erpApi.report(view.printers.map((p) => report(p, this.fresh(p), now.jobs))).catch(() => undefined);
      for (const printer of view.printers) this.next(printer, now.jobs);
      for (const job of now.jobs) {
        if (isWaiting(job) && approvalNow(job, this.now()) !== "ask" && !view.printers.some((p) => p.key === job.dispatch.printer_id)) await this.refuse(job, "printer_offline", t.erp.notes.notShared);
      }
    } finally {
      this.ticking = false;
    }
  }

  private fresh(printer: SharedPrinter): Seen | null {
    const seen = this.seen.get(printer.id);
    return seen && this.now() - seen.at < FRESH_MS ? seen : null;
  }

  private async look(printer: SharedPrinter, active: boolean, always = false): Promise<Seen | null> {
    const known = this.seen.get(printer.id);
    const often = active || (known && isBusy(known.detail, known.job)) ? ACTIVE_MS : IDLE_MS;
    // A little early rather than a whole turn late.
    if (!always && this.now() - (this.askedAt.get(printer.id) ?? -Infinity) < often - 500) return null;
    this.askedAt.set(printer.id, this.now());
    try {
      const [detail, job, bed] = await Promise.all([
        printerApi.printerDetail(printer.id),
        printerApi.job(printer.id),
        isBambu(printer.id) ? null : bedApi.calibration(printer.id).catch(() => null),
      ]);
      const seen: Seen = { detail, job: settleJob(job, detail), proven: bed?.proven ?? false, at: this.now() };
      this.seen.set(printer.id, seen);
      if (detail.printer.online) this.offlineSince.delete(printer.id);
      else if (!this.offlineSince.has(printer.id)) this.offlineSince.set(printer.id, this.now());
      return seen;
    } catch {
      if (!this.offlineSince.has(printer.id)) this.offlineSince.set(printer.id, this.now());
      return null;
    }
  }

  private async followAll(printer: SharedPrinter, jobs: ErpJob[]): Promise<void> {
    // Only what the printer just said counts: an old answer could be about the print before.
    const seen = this.fresh(printer);
    for (const job of jobs) {
      const id = job.dispatch.job_id;
      const at = seen && (!job.starting || seen.at > job.changedAt) ? seen.job : null;
      const step = follow(job, at, this.lastProgress.get(id), this.now());
      if (at && at.projectId === job.printerJob) {
        this.lastProgress.set(id, Math.max(at.progress, this.lastProgress.get(id) ?? 0));
        setProgress(id, Math.round(at.progress));
      }
      if (!step) continue;
      if (step.do === "seen") await erpApi.seen(id, step.printerJob).catch(() => undefined);
      else await this.advance(job, step.change);
      await loadJobs().catch(() => undefined);
    }
  }

  private async advance(job: ErpJob, change: ErpChange): Promise<void> {
    await erpApi.advance(job.dispatch.job_id, change).catch(() => undefined);
  }

  private async refuse(job: ErpJob, reason: ErpReason, note?: string): Promise<void> {
    await this.advance(job, { state: "refused", reason, note });
    await loadJobs().catch(() => undefined);
  }

  /** Starts the oldest job this printer may print with nobody here. */
  private next(printer: SharedPrinter, jobs: readonly ErpJob[]): void {
    if (this.working.has(printer.id)) return;
    const mine = jobs.filter((j) => j.dispatch.printer_id === printer.key && !isOver(j.state));
    // One was just ordered, or nobody knows whether it began: the plate may not be free.
    if (mine.some((j) => j.starting || j.state === "unsure")) return;
    const auto = mine.filter((j) => isWaiting(j) && approvalNow(j, this.now()) !== "ask" && erpNow().printing !== j.dispatch.job_id);
    const printing = mine.some((j) => j.state === "printing" || j.state === "paused");
    // The camera looks again when the other one ends. A person's word was about the plate before it.
    const job = auto.find((j) => !printing || j.dispatch.approval === "person");
    if (!job || this.now() < (this.retryAt.get(job.dispatch.job_id) ?? 0)) return;
    this.working.add(printer.id);
    void this.print(printer, job).finally(() => {
      this.working.delete(printer.id);
      setBusy(job.dispatch.job_id, null);
    });
  }

  private async print(printer: SharedPrinter, job: ErpJob): Promise<void> {
    const id = job.dispatch.job_id;
    let prepared: Prepared | null = null;
    try {
      const before = await this.free(printer);
      if (!before) return;
      setBusy(id, "preparing");
      await this.advance(job, { state: "downloading" });
      prepared = await prepare(job.dispatch, printer, () => this.advance(job, { state: "slicing" }));
      const plan = planOf(job.dispatch, prepared);
      fedBy(job.dispatch, prepared, before.detail);
      if (job.dispatch.approval === "camera") {
        setBusy(id, "checkingBed");
        await this.advance(job, { state: "bed_checking" });
        const bed = before.proven ? await this.eyes.checkBed(before.detail) : "uncertain";
        if (bed !== "clear") throw new Refusal(bed === "occupied" ? "bed_occupied" : "bed_uncertain");
      }
      // All that took a while: a spool may be gone, or someone started something.
      const ready = await this.free(printer);
      if (!ready) return;
      const mapping = fedBy(job.dispatch, prepared, ready.detail);
      setBusy(id, "sending");
      const jobBefore = ready.job?.projectId ?? null;
      // From here on only the printer knows. Cancelled meanwhile, this fails and nothing goes out.
      try {
        await erpApi.starting(id, jobBefore, plan);
      } catch {
        return;
      }
      await this.send(job, prepared, ready.detail, mapping, jobBefore);
    } catch (e) {
      await this.trouble(job, e);
    } finally {
      prepared?.release();
      await loadJobs().catch(() => undefined);
    }
  }

  private async send(job: ErpJob, prepared: Prepared, detail: PrinterDetail, mapping: SlotMapping[], jobBefore: number | null): Promise<void> {
    const { result, machine } = prepared;
    try {
      await sendPlate(
        detail,
        {
          gcode: result.gcodePath,
          colors: prepared.colors,
          slots: prepared.materials.length,
          seconds: result.summary.printSeconds,
          layers: result.summary.fileLayers ?? 0,
          changes: result.summary.changes ?? [],
          pauses: prepared.pauses,
          machine: machine.name,
          byHand: false,
        },
        { name: printName(job.dispatch), mapping, bed: job.dispatch.approval === "camera" ? "unattended" : "person", jobBefore },
      );
    } catch (e) {
      const error = asAppError(e);
      // It may have begun: the next readings of the printer say so, or a person does.
      if (!surelyNot(error)) return;
      await erpApi.notStarted(job.dispatch.job_id).catch(() => undefined);
      throw new Refusal(reasonFor(error), troubleText(error));
    }
  }

  /** The printer as it is now, when it can take a print; null to wait a little more. */
  private async free(printer: SharedPrinter): Promise<Seen | null> {
    const seen = await this.look(printer, true, true);
    if (!seen?.detail.printer.online) {
      if (this.now() - (this.offlineSince.get(printer.id) ?? this.now()) > OFFLINE_MS) throw new Refusal("printer_offline");
      return null;
    }
    if (isBusy(seen.detail, seen.job)) throw new Refusal("printer_busy");
    if (seen.detail.local?.control === "readOnly") throw new Refusal("printer_error", errorText({ code: "bambuLocked", detail: "" }));
    return seen;
  }

  private async trouble(job: ErpJob, e: unknown): Promise<void> {
    if (e instanceof Refusal) return this.refuse(job, e.reason, e.note);
    const error = asAppError(e);
    // Cancelled meanwhile: nothing left to say.
    if (error.code === "erpUnknownJob" || error.code === "erpNotWaiting") return;
    if (isPassing(error)) {
      this.retryAt.set(job.dispatch.job_id, this.now() + RETRY_MS);
      return;
    }
    return this.refuse(job, error.code === "erpDisk" ? "other" : "file_broken", troubleText(error));
  }

  /** A button pressed in the ERP. */
  async command(c: ErpCommand): Promise<void> {
    const { view, jobs } = erpNow();
    const printer = view?.printers.find((p) => p.key === c.printer_id);
    if (!view?.on || !printer) return;
    const at = await printerApi.job(printer.id).catch(() => null);
    if (!at) return;
    // Meant for another print than the one that is there now.
    if (c.job_id && jobs.find((j) => j.dispatch.job_id === c.job_id)?.printerJob !== at.projectId) return;
    await printerApi.control(printer.id, at.projectId, c.action).catch(() => undefined);
    this.askedAt.delete(printer.id);
    await this.tick();
  }
}

/** The printers this app reaches, as they can be shared with the ERP. */
/** A Bambu that was just switched on, or an app that just opened, takes a moment to say it. */
async function serialOf(id: number): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1500));
    const serial = (await bambuApi.printerDetail(id).catch(() => null))?.device.serial;
    if (serial) return serial;
  }
  return null;
}

/** The printers of this app; the key is empty while nobody can tell which one it is. */
export async function shareable(): Promise<SharedPrinter[]> {
  const list = await printerApi.printers();
  const bambu = list.some((p) => isBambu(p.id)) ? list.filter((p) => isBambu(p.id)) : [];
  // The same printer has the same serial number for whoever reaches it; its number here is only ours.
  const serials = new Map(
    await Promise.all(bambu.map(async (p) => [p.id, await serialOf(p.id)] as const)),
  );
  return list.map((p) => ({
    id: p.id,
    key: !isBambu(p.id) ? `anycubic-${p.id}` : serials.get(p.id) ? `bambu-${serials.get(p.id)}` : "",
    name: p.name,
    model: p.model,
    driver: isBambu(p.id) ? ("bambu_lan" as const) : ("anycubic_cloud" as const),
  }));
}
