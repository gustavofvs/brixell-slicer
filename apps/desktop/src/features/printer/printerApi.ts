import { bambuApi, isBambu } from "./bambuApi";
import {
  cloudApi,
  type AceFeedAction,
  type AiSettingsInput,
  type CloudPrinter,
  type CloudStatus,
  type FanChannel,
  type JobControl,
  type MoveAxis,
  type MoveDirection,
  type SendPrintArgs,
} from "./cloudApi";

const local = (): Promise<CloudPrinter[]> =>
  bambuApi.printers().then(
    (list) => list,
    () => [],
  );

/** Prints this app paused itself; any other pause has its reason at the printer. */
const pausedHere = new Set<number>();
export const wasPausedHere = (projectId: number) => pausedHere.has(projectId);

/**
 * Every printer the app talks to behind the same calls: the ones in the
 * Anycubic Cloud and the Bambu Lab ones in the local network.
 */
export const printerApi = {
  /** Signed in when any printer can be reached: with a linked Bambu Lab no account is needed. */
  status: async (): Promise<CloudStatus> => {
    const [bambu, cloud] = await Promise.all([
      local(),
      cloudApi.status().then(
        (status) => ({ status }),
        (error: unknown) => ({ error }),
      ),
    ]);
    if (bambu.length === 0) {
      if ("error" in cloud) throw cloud.error;
      return cloud.status;
    }
    return { signedIn: true, user: "status" in cloud ? cloud.status.user : null };
  },
  /** One side failing does not hide the printers of the other. */
  printers: async (): Promise<CloudPrinter[]> => {
    const [bambu, cloud] = await Promise.all([
      local(),
      cloudApi.printers().then(
        (list) => ({ list }),
        (error: unknown) => ({ error }),
      ),
    ]);
    if ("list" in cloud) return bambu.length > 0 ? [...cloud.list, ...bambu] : cloud.list;
    if (bambu.length === 0) throw cloud.error;
    return bambu;
  },
  /** Hears when the printers may be others: a sign-in, or one linked or unlinked. */
  onLogin: async (cb: (ok: boolean) => void) => {
    const quiet = bambuApi.onChange(() => cb(true));
    const un = await cloudApi.onLogin(cb);
    return () => {
      quiet();
      un();
    };
  },
  printerDetail: (id: number) => (isBambu(id) ? bambuApi : cloudApi).printerDetail(id),
  job: (id: number) => (isBambu(id) ? bambuApi.job(id) : cloudApi.job(id)),
  sendPrint: async (args: SendPrintArgs): Promise<void> => {
    if (isBambu(args.printerId)) await bambuApi.sendPrint(args);
    else await cloudApi.sendPrint(args);
  },
  control: async (id: number, projectId: number, control: JobControl): Promise<void> => {
    if (isBambu(id)) await bambuApi.control(id, control);
    else await cloudApi.control(id, projectId, control);
    if (control === "pause") pausedHere.add(projectId);
    else pausedHere.delete(projectId);
  },
  /** Whether the app itself can leave a part out, or only the printer's screen. */
  canSkipParts: (id: number) => isBambu(id),
  skipParts: (id: number, parts: number[]) => bambuApi.skipParts(id, parts),
  setTemperature: (id: number, nozzle: number | null, bed: number | null, extruder?: number) =>
    isBambu(id) ? bambuApi.setTemperature(id, { nozzle, bed, extruder }) : cloudApi.setTemperature(id, nozzle, bed),
  setFan: (id: number, speedPct: number, channel: FanChannel) =>
    isBambu(id) ? bambuApi.setFan(id, speedPct, channel) : cloudApi.setFan(id, speedPct, channel),
  setSpeedMode: (id: number, projectId: number, mode: number) => (isBambu(id) ? bambuApi.setSpeedMode(id, mode) : cloudApi.setSpeedMode(id, projectId, mode)),
  moveAxis: (id: number, axis: MoveAxis, direction: MoveDirection, distanceMm: number) =>
    isBambu(id) ? bambuApi.moveAxis(id, axis, direction, distanceMm) : cloudApi.moveAxis(id, axis, direction, distanceMm),
  disengageMotors: (id: number) => (isBambu(id) ? bambuApi.disengageMotors(id) : cloudApi.disengageMotors(id)),
  setDrying: (id: number, boxId: number, active: boolean, targetTemp: number, durationMinutes: number) =>
    isBambu(id) ? bambuApi.setDrying(id, boxId, active, targetTemp, durationMinutes) : cloudApi.setDrying(id, boxId, active, targetTemp, durationMinutes),
  setAceSlot: (id: number, boxId: number, slotIndex: number, material: string, color: [number, number, number]) =>
    isBambu(id) ? bambuApi.setSlot(id, boxId, slotIndex, material, color) : cloudApi.setAceSlot(id, boxId, slotIndex, material, color),
  setAceAutoFeed: (id: number, boxId: number, enabled: boolean) => cloudApi.setAceAutoFeed(id, boxId, enabled),
  setLight: (id: number, projectId: number | null, on: boolean, lightType?: number | null, brightness?: number | null) =>
    isBambu(id) ? bambuApi.setLight(id, on) : cloudApi.setLight(id, projectId, on, lightType, brightness),
  refreshAce: (id: number) => (isBambu(id) ? bambuApi.refresh(id) : cloudApi.refreshAce(id)),
  aceFeedFilament: (id: number, boxId: number, slotIndex: number, action: AceFeedAction) =>
    isBambu(id) ? bambuApi.feedFilament(id, boxId, slotIndex, action) : cloudApi.aceFeedFilament(id, boxId, slotIndex, action),
  setAiSettings: (id: number, settings: AiSettingsInput) => (isBambu(id) ? bambuApi.setAiSettings(id, settings) : cloudApi.setAiSettings(id, settings)),
  renamePrinter: (id: number, name: string) => (isBambu(id) ? bambuApi.rename(id, name) : cloudApi.renamePrinter(id, name)),
  updatePrinterFirmware: (id: number, currentVersion: string) => cloudApi.updatePrinterFirmware(id, currentVersion),
  updateAceFirmware: (id: number, boxId: number) => cloudApi.updateAceFirmware(id, boxId),
};
