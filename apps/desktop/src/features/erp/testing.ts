import type { CloudJob, PrinterDetail } from "../printer/cloudApi";
import type { Dispatch, ErpJob, ErpView, SharedPrinter } from "./api";

/** Made-up jobs and printers for the tests. */
export const shared: SharedPrinter = { id: 42, key: "anycubic-42", name: "Kobra", model: "Anycubic Kobra 4", driver: "anycubic_cloud" };

export const view = (next: Partial<ErpView> = {}): ErpView => ({
  on: true,
  address: "http://localhost:8080",
  company: { id: "1", name: "Shop" },
  printers: [shared],
  status: { kind: "online", company: "Shop" },
  ...next,
});

export function job(next: Partial<Omit<ErpJob, "dispatch">> = {}, dispatch: Partial<Dispatch> = {}): ErpJob {
  return {
    dispatch: {
      job_id: "5b0c1e52-6f5e-4d0e",
      printer_id: shared.key,
      title: "Soccer trophy",
      approval: "person",
      project: { path: "/v1/files/1", name: "trophy.3mf", sha256: "a".repeat(64), size_bytes: 1 },
      filaments: [{ filament_id: "gold", material: "PETG", color_name: "Gold", color_hex: "#d4af37", grams: 100 }],
      ...dispatch,
    },
    state: "accepted",
    receivedAt: 1_000_000,
    changedAt: 1_000_000,
    reason: null,
    note: null,
    starting: false,
    jobBefore: null,
    printerJob: null,
    plan: null,
    ...next,
  };
}

export function onPrinter(next: Partial<CloudJob> = {}): CloudJob {
  return {
    projectId: 8,
    printerId: shared.id,
    name: "Soccer trophy 5b0c1e.gcode",
    state: "printing",
    statusCode: null,
    progress: 40,
    remainingMinutes: 30,
    elapsedMinutes: 20,
    currentLayer: 12,
    totalLayers: 80,
    layerHeight: null,
    totalTime: null,
    filamentUsedMm: null,
    fanSpeed: null,
    targetNozzleTemp: null,
    targetBedTemp: null,
    speedMode: null,
    speedModes: [],
    reason: null,
    imageUrl: null,
    ...next,
  };
}

export function printer(slots: [string, [number, number, number]][] = [["PETG", [212, 175, 55]]], next: { online?: boolean; busy?: boolean } = {}): PrinterDetail {
  return {
    printer: { id: shared.id, name: shared.name, model: shared.model, online: true, busy: false, ...next },
    ace:
      slots.length === 0
        ? []
        : [
            {
              id: 1,
              name: "ACE",
              temp: null,
              humidity: null,
              loadedSlot: null,
              autoFeed: null,
              drying: null,
              slots: slots.map(([material, color], index) => ({ index, material, color, loaded: true, rfid: false })),
            },
          ],
    temperatures: { nozzle: 25, targetNozzle: 0, bed: 24, targetBed: 0, nozzleLimit: null, bedLimit: null },
    device: {
      firmware: null,
      latestFirmware: null,
      firmwareUpdateAvailable: false,
      printCount: null,
      totalPrintTime: null,
      materialUsed: null,
      nozzleDiameter: 0.4,
      buildVolume: null,
      mac: null,
      serial: null,
      aceFirmware: [],
    },
    features: { autoLeveling: true, timelapse: null, vibrationCompensation: null, flowCalibration: null, camera: true, axisMove: true, light: null, lightTypes: [], aiDetection: null },
  };
}
