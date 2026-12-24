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

/** Every step the cloud tells apart (brixell_anycubic_cloud::Stage). */
export type Stage = "downloading" | "checking" | "preheating" | "slicing" | "printing" | "paused" | "finished" | "cancelled" | "unknown";

export interface DeviceInfo {
  firmware: string | null;
  firmwareUpdate: string | null;
  serial: string | null;
  printCount: number | null;
  printTimeTotal: string | null;
  materialUsed: string | null;
  buildVolume: [number, number, number] | null;
  aceFirmware: string | null;
  lightType: number | null;
  lightOn: boolean | null;
}

export interface Temps {
  nozzle: number | null;
  bed: number | null;
  nozzleTarget: number | null;
  bedTarget: number | null;
  nozzleRange: [number, number] | null;
  bedRange: [number, number] | null;
}

export interface Drying {
  active: boolean;
  targetTemp: number;
  durationMinutes: number;
  remainingMinutes: number | null;
}

export interface AceUnit {
  id: number;
  position: number;
  slots: CloudAceSlot[];
  activeSlot: number | null;
  temp: number | null;
  humidity: number | null;
  drying: Drying | null;
  autoFeed: boolean | null;
}

export interface JobMaterial {
  filament: number;
  slot: number | null;
  material: string;
  color: [number, number, number];
  grams: number | null;
}

export interface LiveJob extends CloudJob {
  stage: Stage;
  currentLayer: number | null;
  totalLayers: number | null;
  /** Unix seconds. */
  startedAt: number | null;
  endedAt: number | null;
  image: string | null;
  fanPercent: number | null;
  speedMode: number | null;
  speedModes: { mode: number; title: string }[];
  layerHeight: number | null;
  modelHeight: number | null;
  materials: JobMaterial[];
  downloadProgress: number | null;
  message: string | null;
}

export interface LiveStatus {
  printer: CloudPrinter;
  device: DeviceInfo;
  temps: Temps;
  ace: AceUnit[];
  job: LiveJob | null;
  recent: CloudJob[];
}

/** Orders of the printer panel (brixell_anycubic_cloud::PrinterAction). */
export type PrinterAction =
  | { kind: "temperature"; nozzle?: number; bed?: number }
  | { kind: "fan"; percent: number }
  | { kind: "light"; on: boolean; lightType?: number | null }
  | { kind: "speedMode"; projectId: number; mode: number }
  | { kind: "move"; axis: "x" | "y" | "z"; mm: number }
  | { kind: "home"; axis: "xy" | "z" }
  | { kind: "motorsOff" }
  | { kind: "dry"; boxId: number; temp: number; minutes: number }
  | { kind: "stopDrying"; boxId: number }
  | { kind: "feed"; boxId: number; slot: number }
  | { kind: "retract"; boxId: number }
  | { kind: "autoFeed"; boxId: number; on: boolean };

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
  live: (printerId: number) => invoke<LiveStatus>("cloud_live", { printerId }),
  action: (printerId: number, action: PrinterAction) => invoke<void>("cloud_action", { printerId, action }),
  /** Job thumbnail as a data: address. */
  image: (url: string) => invoke<string>("cloud_image", { url }),
};
