import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** Types mirrored from crates/anycubic-cloud and apps/desktop/src-tauri/src/cloud_commands.rs. */
export interface CloudUser {
  id: number;
  email: string | null;
  nickname: string | null;
}

export interface CloudStatus {
  signedIn: boolean;
  user: CloudUser | null;
}

export interface CloudPrinter {
  id: number;
  name: string;
  model: string;
  online: boolean;
  busy: boolean;
}

export interface CloudAceSlot {
  /** Across every ACE box, from 0. */
  index: number;
  material: string;
  color: [number, number, number];
  loaded: boolean;
  rfid: boolean;
}

export interface PrinterDetail {
  printer: CloudPrinter;
  ace: { id: number; slots: CloudAceSlot[] }[];
}

export interface SlotMapping {
  /** Filament of the G-code, from 0. */
  filament: number;
  /** ACE slot, from 0. */
  slot: number;
  material: string;
  color: [number, number, number];
  grams: number;
}

export type JobState = "printing" | "paused" | "finished" | "cancelled" | "preparing" | "unknown";

export interface CloudJob {
  projectId: number;
  printerId: number;
  name: string;
  state: JobState;
  progress: number;
  remainingMinutes: number | null;
  elapsedMinutes: number | null;
}

export type JobControl = "pause" | "resume" | "stop";

/** The printer picked last, shared by sending and the ACE sync. */
export const LAST_PRINTER_KEY = "brixell.cloud.lastPrinter";

export const cloudApi = {
  status: () => invoke<CloudStatus>("cloud_status"),
  /** Opens the Anycubic sign-in window; `onLogin` hears when it is done. */
  login: () => invoke<void>("cloud_login"),
  onLogin: (cb: (ok: boolean) => void): Promise<UnlistenFn> => listen<boolean>("anycubic-cloud-login", (e) => cb(e.payload)),
  logout: () => invoke<void>("cloud_logout"),
  printers: () => invoke<CloudPrinter[]>("cloud_printers"),
  printerDetail: (printerId: number) => invoke<PrinterDetail>("cloud_printer_detail", { printerId }),
  sendPrint: (args: { printerId: number; gcode?: string; fileName: string; filaments: number; mapping: SlotMapping[]; pauses: number[]; machine?: string }) =>
    invoke<string>("cloud_send_print", { args }),
  job: (printerId: number) => invoke<CloudJob | null>("cloud_job", { printerId }),
  control: (printerId: number, projectId: number, control: JobControl) => invoke<void>("cloud_control", { printerId, projectId, control }),
};
