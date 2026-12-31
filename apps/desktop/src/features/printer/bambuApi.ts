import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import type {
  AceFeedAction,
  AiSettingsInput,
  CloudJob,
  CloudPrinter,
  FanChannel,
  JobControl,
  MoveAxis,
  MoveDirection,
  PrinterDetail,
  SendPrintArgs,
} from "./cloudApi";

/**
 * Bambu Lab printers, reached straight over the local network with the access
 * code on their own screen. Mirrored from apps/desktop/src-tauri/src/bambu_commands.rs.
 */
export interface BambuModel {
  code: string;
  name: string;
}

/** A printer that said hello in this network. */
export interface NearbyBambu {
  host: string;
  serial: string;
  name: string;
  /** Null for one newer than this app. */
  model: string | null;
  modelName: string;
  /** It is in LAN Only mode, away from the maker's cloud. */
  lan: boolean;
  linked: boolean;
}

export interface LinkArgs {
  host: string;
  code: string;
  serial?: string;
  model?: string;
  name?: string;
}

/** These printers have negative numbers, so they never meet the ones of a cloud. */
export const isBambu = (printerId: number) => printerId < 0;

let linked: CloudPrinter[] | null = null;
const watchers = new Set<() => void>();

function keep(list: CloudPrinter[] | null | undefined): CloudPrinter[] {
  const next = Array.isArray(list) ? list : [];
  const known = (l: CloudPrinter[] | null) => l?.map((p) => `${p.id}:${p.name}:${p.model}`).join("|");
  const changed = known(linked) !== known(next);
  // The same list stays the same object, or whoever reads again on a change would never stop.
  if (!linked || changed) {
    linked = next;
    for (const w of watchers) w();
  }
  return next;
}

const watch = (cb: () => void) => {
  watchers.add(cb);
  return () => void watchers.delete(cb);
};

/** The linked printers; null while nobody has asked yet. */
export function useBambuPrinters(): CloudPrinter[] | null {
  return useSyncExternalStore(watch, () => linked);
}

/** For tests: as when the app opens. */
export function forgetBambuPrinters(): void {
  linked = null;
}

let searching: Promise<NearbyBambu[]> | null = null;

export const bambuApi = {
  models: () => invoke<BambuModel[]>("bambu_models"),
  /** Listens for a few seconds; whoever asks meanwhile hears the same answer. */
  discover: () => (searching ??= invoke<NearbyBambu[]>("bambu_discover").finally(() => (searching = null))),
  link: async (args: LinkArgs) => {
    const printer = await invoke<CloudPrinter>("bambu_add", { args });
    await bambuApi.printers();
    return printer;
  },
  unlink: async (printerId: number) => {
    await invoke<void>("bambu_remove", { printerId });
    await bambuApi.printers();
  },
  printers: async () => keep(await invoke<CloudPrinter[]>("bambu_printers")),
  /** Hears when a printer is linked, unlinked or renamed. */
  onChange: watch,
  printerDetail: (printerId: number) => invoke<PrinterDetail>("bambu_printer_detail", { printerId }),
  job: (printerId: number) => invoke<CloudJob | null>("bambu_job", { printerId }),
  control: (printerId: number, control: JobControl) => invoke<void>("bambu_control", { printerId, control }),
  skipParts: (printerId: number, parts: number[]) => invoke<void>("bambu_skip_parts", { printerId, parts }),
  setTemperature: (printerId: number, to: { nozzle?: number | null; bed?: number | null; chamber?: number | null; extruder?: number | null }) =>
    invoke<void>("bambu_set_temperature", {
      printerId,
      nozzle: to.nozzle ?? null,
      bed: to.bed ?? null,
      chamber: to.chamber ?? null,
      extruder: to.extruder ?? null,
    }),
  setFan: (printerId: number, speedPct: number, channel: FanChannel) => invoke<void>("bambu_set_fan", { printerId, speedPct, channel }),
  setSpeedMode: (printerId: number, mode: number) => invoke<void>("bambu_set_speed_mode", { printerId, mode }),
  moveAxis: (printerId: number, axis: MoveAxis, direction: MoveDirection, distanceMm: number) =>
    invoke<void>("bambu_move_axis", { printerId, axis, direction, distanceMm }),
  disengageMotors: (printerId: number) => invoke<void>("bambu_disengage_motors", { printerId }),
  setLight: (printerId: number, on: boolean) => invoke<void>("bambu_set_light", { printerId, on }),
  feedFilament: (printerId: number, boxId: number, slotIndex: number, action: AceFeedAction) =>
    invoke<void>("bambu_feed_filament", { printerId, boxId, slotIndex, action }),
  setSlot: (printerId: number, boxId: number, slotIndex: number, material: string, color: [number, number, number]) =>
    invoke<void>("bambu_set_slot", { printerId, boxId, slotIndex, material, color }),
  setDrying: (printerId: number, boxId: number, active: boolean, targetTemp: number, durationMinutes: number) =>
    invoke<void>("bambu_set_drying", { printerId, boxId, active, targetTemp, durationMinutes }),
  refresh: (printerId: number) => invoke<void>("bambu_refresh", { printerId }),
  setAiSettings: (printerId: number, settings: AiSettingsInput) => invoke<void>("bambu_set_ai_settings", { printerId, settings }),
  rename: async (printerId: number, name: string) => {
    const kept = await invoke<string>("bambu_rename", { printerId, name });
    await bambuApi.printers();
    return kept;
  },
  clearError: (printerId: number) => invoke<void>("bambu_clear_error", { printerId }),
  sendPrint: (args: SendPrintArgs) => invoke<void>("bambu_send_print", { args }),
  /** How much of the file is already on the printer, from 0 to 1. */
  onUpload: (cb: (printerId: number, share: number) => void): Promise<UnlistenFn> =>
    listen<{ printerId: number; share: number }>("bambu-upload", (e) => cb(e.payload.printerId, e.payload.share)),
  /** Frames arrive on `onFrame` until `stopCamera(watch)`; the promise ends with the video. */
  camera: (printerId: number, watch: string, onFrame: (frame: ArrayBuffer) => void) => {
    const frames = new Channel<ArrayBuffer>();
    frames.onmessage = onFrame;
    return invoke<void>("bambu_camera", { printerId, watch, frames });
  },
  stopCamera: (watch: string) => invoke<void>("bambu_camera_stop", { watch }),
};
