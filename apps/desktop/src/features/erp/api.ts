import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { inDesktopApp } from "@/lib/tauri";
import type { AppError, ProjectFile } from "../slicer/types";

/** Types mirrored from crates/erp-bridge and apps/desktop/src-tauri/src/erp_commands.rs. */
export type ErpJobState = "accepted" | "downloading" | "bed_checking" | "slicing" | "printing" | "paused" | "done" | "failed" | "refused" | "unsure";

export type ErpReason =
  | "person"
  | "cancelled"
  | "no_filament"
  | "not_enough"
  | "bed_occupied"
  | "bed_uncertain"
  | "printer_busy"
  | "printer_offline"
  | "file_broken"
  | "printer_error"
  | "other";

export type Driver = "anycubic_cloud" | "anycubic_lan" | "bambu_lan" | "moonraker" | "plugin";

export interface ErpFilament {
  filament_id: string;
  material: string;
  color_name: string;
  color_hex: string;
  grams: number;
}

/** What the ERP asks for, as it comes in the contract. */
export interface Dispatch {
  job_id: string;
  printer_id: string;
  title: string;
  label?: string;
  order?: string;
  due_at?: string;
  details?: { label: string; value: string }[];
  /** How the empty bed is assured: someone presses print here, someone already said so, or the camera does. */
  approval: "ask" | "person" | "camera";
  project: { path: string; name: string; sha256: string; size_bytes: number };
  filaments: ErpFilament[];
  seconds?: number;
}

export interface ErpPlan {
  seconds: number;
  filaments: { filament_id: string; grams: number }[];
}

export interface ErpJob {
  dispatch: Dispatch;
  state: ErpJobState;
  /** Milliseconds since 1970, like `changedAt`. */
  receivedAt: number;
  changedAt: number;
  reason: ErpReason | null;
  note: string | null;
  /** The print was ordered and nobody saw it begin yet. */
  starting: boolean;
  /** The printer's last job before this one. */
  jobBefore: number | null;
  /** This one, as the printer numbers it. */
  printerJob: number | null;
  plan: ErpPlan | null;
}

export interface ErpChange {
  state: ErpJobState;
  reason?: ErpReason;
  note?: string;
  used_pct?: number;
  seconds?: number;
  filaments?: { filament_id: string; grams: number }[];
}

/** A printer as the ERP sees it. */
export interface ErpPrinter {
  printer_id: string;
  name: string;
  model: string;
  driver: Driver;
  state: "idle" | "printing" | "paused" | "error" | "offline";
  camera_ready: boolean;
  job_id?: string;
  progress_pct?: number;
  layer?: number;
  total_layers?: number;
  nozzle_c?: number;
  bed_c?: number;
  eta_seconds?: number;
  slots: { slot: number; loaded: boolean; material?: string; color_hex?: string }[];
}

/** A printer the person lets the ERP use. `key` is its name there, the same on every computer that reaches it. */
export interface SharedPrinter {
  id: number;
  key: string;
  name: string;
  model: string;
  driver: Driver;
}

export interface Company {
  id: string;
  name: string;
}

export type ErpStatus = { kind: "off" } | { kind: "connecting" } | { kind: "online"; company: string } | { kind: "waiting"; code: string; detail: string };

export interface ErpView {
  on: boolean;
  address: string | null;
  company: Company | null;
  printers: SharedPrinter[];
  status: ErpStatus;
}

export interface ErpCommand {
  printer_id: string;
  action: "pause" | "resume" | "stop";
  job_id?: string;
}

/** A quote the buyer said yes to. */
export interface ErpQuote {
  name: string;
  /** Its colors. */
  label: string;
  buyer: string;
  due_at: string | null;
  quantity: number;
  /** Of the whole order, in hundredths of `currency`. */
  price_cents: number;
  currency: string;
  /** Printing one of them. */
  seconds: number;
}

export interface QuoteProject {
  name: string;
  objects: { id: number; matrix: number[] }[];
  app: ProjectFile;
}

export const erpApi = {
  status: () => invoke<ErpView>("erp_status"),
  companies: (typed: string) => invoke<{ address: string; open: boolean; companies: Company[] }>("erp_companies", { typed }),
  connect: (typed: string, company: Company) => invoke<void>("erp_connect", { typed, company }),
  disconnect: () => invoke<void>("erp_disconnect"),
  setPrinters: (printers: SharedPrinter[]) => invoke<void>("erp_set_printers", { printers }),
  jobs: () => invoke<ErpJob[]>("erp_jobs"),
  report: (printers: ErpPrinter[]) => invoke<void>("erp_report", { printers }),
  /** False when it was already there, or over. */
  advance: (id: string, change: ErpChange) => invoke<boolean>("erp_advance", { id, change }),
  /** Right before the print is ordered; when it fails, the order must not go. */
  starting: (id: string, jobBefore: number | null, plan: ErpPlan) => invoke<void>("erp_starting", { id, jobBefore, plan }),
  /** The printer refused the order, for certain. */
  notStarted: (id: string) => invoke<void>("erp_not_started", { id }),
  /** The print showed up on the printer. */
  seen: (id: string, printerJob: number) => invoke<void>("erp_seen", { id, printerJob }),
  /** Brings the project of a job and says where it is. */
  download: (id: string) => invoke<string>("erp_download", { id }),
  /** The same `id` never makes two orders. The project may fail on its own, with the order made. */
  orderQuote: (id: string, quote: ErpQuote, project: QuoteProject | null) => invoke<{ number: string; projectError: AppError | null }>("erp_order_quote", { id, quote, project }),
  onStatus: (cb: () => void) => listen("erp-status", () => cb()),
  onJobs: (cb: () => void) => listen("erp-jobs", () => cb()),
  onCommand: (cb: (c: ErpCommand) => void) => listen<ErpCommand>("erp-command", (e) => cb(e.payload)),
};

export const isOver = (state: ErpJobState) => state === "done" || state === "failed" || state === "refused";

/** What the app is doing with a job right now, finer than its state on paper. */
export type Busy = "preparing" | "checkingBed" | "sending";

export interface ErpStore {
  /** Null until the app said how it is. */
  view: ErpView | null;
  /** Oldest first. */
  jobs: ErpJob[];
  busy: Readonly<Record<string, Busy>>;
  /** Percentage of the ones on a printer. */
  progress: Readonly<Record<string, number>>;
  /** The job a person is about to print here. */
  printing: string | null;
}

const EMPTY: ErpStore = { view: null, jobs: [], busy: {}, progress: {}, printing: null };
let store = EMPTY;
const watchers = new Set<() => void>();

function put(next: Partial<ErpStore>) {
  store = { ...store, ...next };
  for (const w of watchers) w();
}

export const erpNow = () => store;

export function setBusy(id: string, busy: Busy | null) {
  const rest = { ...store.busy };
  delete rest[id];
  put({ busy: busy ? { ...rest, [id]: busy } : rest });
}

export function setProgress(id: string, progress: number) {
  if (store.progress[id] !== progress) put({ progress: { ...store.progress, [id]: progress } });
}

/** Opens the print window on a job, or closes it. */
export const printJob = (id: string | null) => put({ printing: id });

const watch = (cb: () => void) => {
  watchers.add(cb);
  return () => void watchers.delete(cb);
};

export const useErp = (): ErpStore => useSyncExternalStore(watch, erpNow);

// Answers may arrive out of order; only the newest question counts.
let askedView = 0;
let askedJobs = 0;

export async function loadView(): Promise<void> {
  const turn = ++askedView;
  const view = await erpApi.status();
  if (turn === askedView) put({ view });
}

export async function loadJobs(): Promise<void> {
  const turn = ++askedJobs;
  const jobs = await erpApi.jobs();
  if (turn === askedJobs) put({ jobs: Array.isArray(jobs) ? jobs : [] });
}

/** For tests: as when the app opens. */
export function forgetErp(next: Partial<ErpStore> = {}): void {
  store = { ...EMPTY, ...next };
}

/** Keeps the store up to date until the answer is called. */
export function followErp(): () => void {
  if (!inDesktopApp()) return () => undefined;
  const quiet = (load: () => Promise<void>) => () => void load().catch(() => undefined);
  const view = quiet(loadView);
  const jobs = quiet(loadJobs);
  const stops = [
    erpApi.onStatus(() => {
      view();
      // Another company has other jobs.
      jobs();
    }),
    erpApi.onJobs(jobs),
  ];
  // Once it hears the changes, so none falls in between.
  void Promise.all(stops).then(() => {
    view();
    jobs();
  }, () => undefined);
  return () => {
    for (const stop of stops) void stop.then((end) => end(), () => undefined);
  };
}
