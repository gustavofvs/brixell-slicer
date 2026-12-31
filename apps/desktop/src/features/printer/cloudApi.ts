import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { BedApproval } from "./workbench/bedApi";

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
  /** Percent left, when the spool tells (Bambu Lab). */
  remain?: number | null;
}

export interface DryingStatus {
  active: boolean;
  targetTemp: number;
  durationMinutes: number;
  remainingMinutes: number;
}

export interface CloudAceBox {
  id: number;
  name: string | null;
  temp: number | null;
  humidity: number | null;
  loadedSlot: number | null;
  autoFeed: boolean | null;
  drying: DryingStatus | null;
  slots: CloudAceSlot[];
  /** A spool that feeds the printer from outside the box (Bambu Lab). */
  external?: boolean;
  /** Hottest it can dry; null for a box that only stores. Missing where the maker does not say. */
  dryMax?: number | null;
  /** On a printer with two nozzles, the one it feeds: 0 right, 1 left. */
  nozzle?: number | null;
}

export interface NozzleReading {
  /** 0 is the right one, 1 the left one. */
  id: number;
  temp: number;
  target: number;
  active: boolean;
}

export interface Temperatures {
  nozzle: number | null;
  targetNozzle: number | null;
  bed: number | null;
  targetBed: number | null;
  nozzleLimit: [number, number] | null;
  bedLimit: [number, number] | null;
  /** Both nozzles, only on a printer with two. */
  nozzles?: NozzleReading[];
  chamber?: number | null;
  targetChamber?: number | null;
  /** Only where the chamber is heated. */
  chamberLimit?: [number, number] | null;
}

export interface PrinterFeatures {
  autoLeveling: boolean | null;
  timelapse: boolean | null;
  vibrationCompensation: boolean | null;
  flowCalibration: boolean | null;
  camera: boolean | null;
  axisMove: boolean | null;
  light: boolean | null;
  lightTypes: number[];
  aiDetection: boolean | null;
}

export interface AceFirmwareInfo {
  boxId: number;
  name: string;
  version: string;
  latestVersion: string | null;
  updateAvailable: boolean;
}

export interface DeviceInfo {
  firmware: string | null;
  latestFirmware: string | null;
  firmwareUpdateAvailable: boolean;
  printCount: number | null;
  totalPrintTime: string | null;
  materialUsed: string | null;
  nozzleDiameter: number | null;
  buildVolume: [number, number, number] | null;
  mac: string | null;
  serial: string | null;
  aceFirmware: AceFirmwareInfo[];
}

export interface PrinterDetail {
  printer: CloudPrinter;
  ace: CloudAceBox[];
  temperatures: Temperatures;
  device: DeviceInfo;
  features: PrinterFeatures;
  /** Only on a printer reached over the local network (see bambuApi.ts). */
  local?: LocalDetail;
}

/** Whether the printer takes orders from this app; "unknown" until it says or refuses one. */
export type LocalControl = "full" | "readOnly" | "unknown";

export interface PrinterAlert {
  code: string;
  /** The maker's page about it. */
  url: string;
  /** 1 stops the printer, 2 is serious, 3 common, 4 only information. */
  severity: number;
}

export interface LocalDetail {
  control: LocalControl;
  /** Why there is no connection: a key of `t.printer.errors`. */
  problem: string | null;
  alerts: PrinterAlert[];
  fans: Record<FanChannel, number | null>;
  lightOn: boolean | null;
  /** The live view is turned off on the printer. */
  cameraOff: boolean;
  aiOn: boolean | null;
  dual: boolean;
}

export interface PrintOptions {
  autoLeveling: boolean;
  timelapse: boolean;
  vibrationCompensation: boolean;
  flowCalibration: boolean;
}

export const DEFAULT_PRINT_OPTIONS: PrintOptions = {
  autoLeveling: false,
  timelapse: false,
  vibrationCompensation: false,
  flowCalibration: false,
};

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

export interface SpeedModeOption {
  mode: number;
  title: string;
}

export interface CloudJob {
  projectId: number;
  printerId: number;
  name: string;
  state: JobState;
  /** Raw status of the cloud; some values have no public meaning (see prepStages.ts). */
  statusCode: number | null;
  progress: number;
  remainingMinutes: number | null;
  elapsedMinutes: number | null;
  currentLayer: number | null;
  totalLayers: number | null;
  layerHeight: number | null;
  totalTime: string | null;
  filamentUsedMm: number | null;
  fanSpeed: number | null;
  targetNozzleTemp: number | null;
  targetBedTemp: number | null;
  speedMode: number | null;
  speedModes: SpeedModeOption[];
  reason: string | null;
  imageUrl: string | null;
  /** What it does right now, or why it stopped (Bambu Lab). */
  stage?: JobStage | null;
  /** Numbers of the parts already left out, when the printer says. */
  skipped?: number[];
}

export type JobStage =
  | "downloading"
  | "heating"
  | "homing"
  | "levelling"
  | "calibrating"
  | "cleaning"
  | "changingFilament"
  | "inspecting"
  | "cooling"
  | "pausedByUser"
  | "pausedByFile"
  | "filamentOut"
  | "coverOpen"
  | "temperatureFault"
  | "nozzleClogged"
  | "amsLost"
  | "lostSteps"
  | "fault";

export interface CameraSession {
  appId: string;
  channel: string;
  rtcToken: string;
  clientUid: number;
  publisherUid: number | null;
  encryptionMode: string | null;
  encryptionKey: string | null;
  encryptionKdfSalt: string | null;
}

export type JobControl = "pause" | "resume" | "stop";
export type MoveAxis = "x" | "y" | "z" | "xy";
export type MoveDirection = "negative" | "positive" | "home";
export type FanChannel = "part" | "aux" | "box";
export type AceFeedAction = "feed" | "retract" | "finish";

export interface AiSettingsInput {
  enabled: boolean;
  /** 0 = low, 1 = medium, 2 = high */
  sensitivity: 0 | 1 | 2;
  /** 0 = notify only, 1 = notify & pause, 2 = auto pause */
  noticeMode: 0 | 1 | 2;
}

/** The printer picked last, shared by sending, the workbench and ACE sync. */
export const LAST_PRINTER_KEY = "brixell.cloud.lastPrinter";
/** Last chosen pre-print options in the send dialog. */
export const PRINT_OPTIONS_KEY = "brixell.cloud.printOptions";

export function loadPrintOptions(): PrintOptions {
  try {
    const raw = localStorage.getItem(PRINT_OPTIONS_KEY);
    if (!raw) return DEFAULT_PRINT_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<PrintOptions>;
    return {
      autoLeveling: !!parsed.autoLeveling,
      timelapse: !!parsed.timelapse,
      vibrationCompensation: !!parsed.vibrationCompensation,
      flowCalibration: !!parsed.flowCalibration,
    };
  } catch {
    return DEFAULT_PRINT_OPTIONS;
  }
}

export function savePrintOptions(options: PrintOptions): void {
  try {
    localStorage.setItem(PRINT_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Storage blocked: keep options for this session only.
  }
}

export function pickPrinter(list: readonly CloudPrinter[]): CloudPrinter | undefined {
  let last = NaN;
  try {
    last = Number(localStorage.getItem(LAST_PRINTER_KEY));
  } catch {
    // Ignore storage access errors and fall back to the first online printer.
  }
  return list.find((p) => p.id === last) ?? list.find((p) => p.online) ?? list[0];
}

export function rememberPrinter(printerId: number): void {
  try {
    localStorage.setItem(LAST_PRINTER_KEY, String(printerId));
  } catch {
    // Ignore storage access errors.
  }
}

export interface SendPrintArgs {
  printerId: number;
  gcode?: string;
  fileName: string;
  filaments: number;
  mapping: SlotMapping[];
  pauses: number[];
  machine?: string;
  options?: PrintOptions;
  /** Who says the plate is empty; without it nothing prints. */
  bed: BedApproval;
}

/** Printers in the Anycubic Cloud. The screens use `printerApi`, which also knows the ones in the local network. */
export const cloudApi = {
  status: () => invoke<CloudStatus>("cloud_status"),
  /** Opens the Anycubic sign-in window; `onLogin` hears when it is done. */
  login: () => invoke<void>("cloud_login"),
  onLogin: (cb: (ok: boolean) => void): Promise<UnlistenFn> => listen<boolean>("anycubic-cloud-login", (e) => cb(e.payload)),
  logout: () => invoke<void>("cloud_logout"),
  printers: () => invoke<CloudPrinter[]>("cloud_printers"),
  printerDetail: (printerId: number) => invoke<PrinterDetail>("cloud_printer_detail", { printerId }),
  sendPrint: (args: SendPrintArgs) => invoke<string>("cloud_send_print", { args }),
  job: (printerId: number) => invoke<CloudJob | null>("cloud_job", { printerId }),
  control: (printerId: number, projectId: number, control: JobControl) => invoke<void>("cloud_control", { printerId, projectId, control }),
  setTemperature: (printerId: number, nozzle: number | null, bed: number | null) => invoke<void>("cloud_set_temperature", { printerId, nozzle, bed }),
  setFan: (printerId: number, speedPct: number, channel: FanChannel) => invoke<void>("cloud_set_fan", { printerId, speedPct, channel }),
  setSpeedMode: (printerId: number, projectId: number, mode: number) => invoke<void>("cloud_set_speed_mode", { printerId, projectId, mode }),
  moveAxis: (printerId: number, axis: MoveAxis, direction: MoveDirection, distanceMm: number) =>
    invoke<void>("cloud_move_axis", { printerId, axis, direction, distanceMm }),
  disengageMotors: (printerId: number) => invoke<void>("cloud_disengage_motors", { printerId }),
  setDrying: (printerId: number, boxId: number, active: boolean, targetTemp: number, durationMinutes: number) =>
    invoke<void>("cloud_set_drying", { printerId, boxId, active, targetTemp, durationMinutes }),
  setAceSlot: (printerId: number, boxId: number, slotIndex: number, material: string, color: [number, number, number]) =>
    invoke<void>("cloud_set_ace_slot", { printerId, boxId, slotIndex, material, color }),
  setAceAutoFeed: (printerId: number, boxId: number, enabled: boolean) => invoke<void>("cloud_set_ace_auto_feed", { printerId, boxId, enabled }),
  setLight: (printerId: number, projectId: number | null, on: boolean, lightType?: number | null, brightness?: number | null) =>
    invoke<void>("cloud_set_light", { printerId, projectId, on, lightType: lightType ?? null, brightness: brightness ?? null }),
  refreshAce: (printerId: number) => invoke<void>("cloud_refresh_ace", { printerId }),
  aceFeedFilament: (printerId: number, boxId: number, slotIndex: number, action: AceFeedAction) =>
    invoke<void>("cloud_ace_feed_filament", { printerId, boxId, slotIndex, action }),
  setAiSettings: (printerId: number, settings: AiSettingsInput) => invoke<void>("cloud_set_ai_settings", { printerId, settings }),
  renamePrinter: (printerId: number, name: string) => invoke<string>("cloud_rename_printer", { printerId, name }),
  updatePrinterFirmware: (printerId: number, currentVersion: string) => invoke<void>("cloud_update_printer_firmware", { printerId, currentVersion }),
  updateAceFirmware: (printerId: number, boxId: number) => invoke<void>("cloud_update_ace_firmware", { printerId, boxId }),
  openCamera: (printerId: number) => invoke<CameraSession>("cloud_open_camera", { printerId }),
};
