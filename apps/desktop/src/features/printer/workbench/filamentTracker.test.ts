import { beforeEach, describe, expect, it } from "vitest";
import type { CloudJob, PrinterDetail } from "../cloudApi";
import {
  formatGrams,
  loadSpoolInventory,
  mmToGrams,
  reconcileInventory,
  saveSpoolInventory,
  spoolFillLevel,
  updateSpoolWeight,
  type SpoolInventory,
} from "./filamentTracker";

function makeDetail(): PrinterDetail {
  return {
    printer: { id: 42, name: "Kobra 4", model: "Anycubic Kobra 4", online: true, busy: true },
    ace: [
      {
        id: 0,
        name: "ACE Pro",
        temp: 30,
        humidity: 25,
        loadedSlot: 0,
        autoFeed: true,
        drying: null,
        slots: [
          { index: 0, material: "PLA", color: [239, 68, 68], loaded: true, rfid: true },
          { index: 1, material: "PETG", color: [37, 99, 235], loaded: true, rfid: false },
          { index: 2, material: "", color: [0, 0, 0], loaded: false, rfid: false },
        ],
      },
    ],
    temperatures: { nozzle: 215, targetNozzle: 215, bed: 60, targetBed: 60, nozzleLimit: [0, 320], bedLimit: [0, 110] },
    device: {
      firmware: "1.0",
      latestFirmware: "1.0",
      firmwareUpdateAvailable: false,
      printCount: 1,
      totalPrintTime: "1h",
      materialUsed: "100g",
      nozzleDiameter: 0.4,
      buildVolume: [260, 260, 260],
      mac: null,
      serial: null,
      aceFirmware: [],
    },
    features: {
      autoLeveling: true,
      timelapse: true,
      vibrationCompensation: true,
      flowCalibration: true,
      camera: true,
      axisMove: true,
      light: true,
      lightTypes: [1, 2],
      aiDetection: true,
    },
  };
}

function makeJob(projectId: number, filamentUsedMm: number): CloudJob {
  return {
    projectId,
    printerId: 42,
    name: "peca",
    state: "printing",
    statusCode: 1,
    progress: 50,
    remainingMinutes: 20,
    elapsedMinutes: 20,
    currentLayer: 50,
    totalLayers: 100,
    layerHeight: 0.2,
    totalTime: "40min",
    filamentUsedMm,
    fanSpeed: 80,
    targetNozzleTemp: 215,
    targetBedTemp: 60,
    speedMode: 2,
    speedModes: [],
    reason: null,
    imageUrl: null,
  };
}

describe("filamentTracker", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("tells nylon from a PLA whose name has the same letters", () => {
    expect(mmToGrams(1000, "PLA Sparkle")).toBe(mmToGrams(1000, "PLA"));
    expect(mmToGrams(1000, "PA-CF")).toBeLessThan(mmToGrams(1000, "PLA"));
  });

  it("converts 1.75 mm extruded length to grams by material density", () => {
    const pla = mmToGrams(10_000, "PLA");
    const petg = mmToGrams(10_000, "PETG");
    const abs = mmToGrams(10_000, "ABS");
    expect(pla).toBeGreaterThan(29);
    expect(pla).toBeLessThan(31);
    expect(petg).toBeGreaterThan(pla);
    expect(abs).toBeLessThan(pla);
    expect(mmToGrams(0, "PLA")).toBe(0);
  });

  it("maps remaining grams to visual 3D tiers and stock status thresholds", () => {
    expect(spoolFillLevel(900, 1000)).toMatchObject({ tier: "full", status: "ok", percent: 90 });
    expect(spoolFillLevel(600, 1000)).toMatchObject({ tier: "half", status: "ok", percent: 60 });
    expect(spoolFillLevel(320, 1000)).toMatchObject({ tier: "quarter", status: "ok", percent: 32 });
    expect(spoolFillLevel(210, 1000)).toMatchObject({ tier: "quarter", status: "low", percent: 21 });
    expect(spoolFillLevel(120, 1000)).toMatchObject({ tier: "low", status: "critical", percent: 12 });
    expect(spoolFillLevel(0, 1000)).toMatchObject({ tier: "empty", status: "empty", percent: 0 });
    // A small spool is judged by its own size.
    expect(spoolFillLevel(250, 250)).toMatchObject({ tier: "full", status: "ok" });
    expect(spoolFillLevel(100, 250)).toMatchObject({ status: "ok" });
    expect(spoolFillLevel(60, 250)).toMatchObject({ status: "low" });
    expect(spoolFillLevel(30, 250)).toMatchObject({ status: "critical" });
    expect(formatGrams(0)).toBe("0 g");
    expect(formatGrams(7.46)).toBe("7,5 g");
    expect(formatGrams(742.3)).toBe("742 g");
  });

  it("deducts incremental extruded grams without double counting and resets on new job", () => {
    const detail = makeDetail();
    const first = reconcileInventory({}, detail, makeJob(101, 10_000), 1000);
    expect(first.changed).toBe(true);
    const afterFirst = first.inventory["0"]!.remainingGrams;
    expect(afterFirst).toBeLessThan(972);
    expect(afterFirst).toBeGreaterThan(969);
    expect(first.inventory["1"]!.remainingGrams).toBe(1000);
    expect(first.inventory["2"]).toBeUndefined();

    // Same job + same mm -> no double deduction.
    const same = reconcileInventory(first.inventory, detail, makeJob(101, 10_000), 2000);
    expect(same.changed).toBe(false);
    expect(same.inventory["0"]!.remainingGrams).toBe(afterFirst);

    // Same job + higher mm -> deducts only delta.
    const grown = reconcileInventory(same.inventory, detail, makeJob(101, 20_000), 3000);
    expect(grown.changed).toBe(true);
    expect(grown.inventory["0"]!.remainingGrams).toBeLessThan(942);
    expect(grown.inventory["0"]!.remainingGrams).toBeGreaterThan(939);

    // New job resets baseline mm from 0.
    const nextJob = reconcileInventory(grown.inventory, detail, makeJob(202, 5_000), 4000);
    expect(nextJob.changed).toBe(true);
    expect(nextJob.inventory["0"]!.lastJobId).toBe(202);
    expect(nextJob.inventory["0"]!.remainingGrams).toBeLessThan(grown.inventory["0"]!.remainingGrams - 14);
  });

  it("charges each colour of a job only for what it printed", () => {
    const detail = makeDetail();
    const slot = (loadedSlot: number) => ({ ...detail, ace: [{ ...detail.ace[0]!, loadedSlot }] });
    const used = (inv: SpoolInventory, key: string) => 1000 - inv[key]!.remainingGrams;

    let inv = reconcileInventory({}, slot(0), makeJob(7, 10_000), 1).inventory;
    inv = reconcileInventory(inv, slot(1), makeJob(7, 11_000), 2).inventory;
    inv = reconcileInventory(inv, slot(0), makeJob(7, 12_000), 3).inventory;

    expect(used(inv, "0")).toBeCloseTo(mmToGrams(11_000, "PLA"), 0);
    expect(used(inv, "1")).toBeCloseTo(mmToGrams(1_000, "PETG"), 0);
  });

  it("counts the rest of a print that ended while nobody watched", () => {
    const start = reconcileInventory({}, makeDetail(), makeJob(9, 1_000), 1).inventory;
    const over = { ...makeJob(9, 4_000), state: "finished" as const };
    const end = reconcileInventory(start, makeDetail(), over, 2);
    expect(1000 - end.inventory["0"]!.remainingGrams).toBeCloseTo(mmToGrams(4_000, "PLA"), 0);
    expect(reconcileInventory(end.inventory, makeDetail(), over, 3).changed).toBe(false);
    // One that was never followed says nothing about the spools.
    expect(reconcileInventory(start, makeDetail(), { ...over, projectId: 10 }, 3).changed).toBe(false);
  });

  it("starts a full spool when the color or the material of a slot changes", () => {
    const detail = makeDetail();
    const swapped = makeDetail();
    swapped.ace[0]!.slots[0]!.color = [0, 0, 0];
    let inv = updateSpoolWeight({}, detail.ace[0]!.slots[0]!, 80, 500, 1);
    inv = reconcileInventory(inv, detail, makeJob(5, 1_000), 2).inventory;
    const later = 10 * 60_000;

    // In the middle of a print, only what comes after counts for the new one.
    const during = reconcileInventory(inv, swapped, makeJob(5, 2_000), later).inventory["0"]!;
    expect(during.capacityGrams).toBe(500);
    expect(500 - during.remainingGrams).toBeCloseTo(mmToGrams(1_000, "PLA"), 0);

    // The person weighed the new spool and then told the printer its color.
    expect(reconcileInventory(inv, swapped, null, 5_000).inventory["0"]!.remainingGrams).toBe(inv["0"]!.remainingGrams);

    // A slot the printer has not read yet keeps its count.
    const unread = makeDetail();
    Object.assign(unread.ace[0]!.slots[0]!, { material: "", color: [0, 0, 0] });
    expect(reconcileInventory(inv, unread, null, later).changed).toBe(false);

    // After the end, nothing does.
    const over = { ...makeJob(5, 4_000), state: "finished" as const };
    const after = reconcileInventory(inv, swapped, over, later).inventory;
    expect(after["0"]!.remainingGrams).toBe(500);
    expect(reconcileInventory(after, swapped, over, later + 1).changed).toBe(false);
  });

  it("persists and clamps manual spool weight updates in localStorage", () => {
    const slot = makeDetail().ace[0]!.slots[0]!;
    const updated = updateSpoolWeight({}, slot, 1500, 1000, 5000);
    expect(updated["0"]!.remainingGrams).toBe(1000);
    saveSpoolInventory(42, updated);
    expect(loadSpoolInventory(42)["0"]!.capacityGrams).toBe(1000);
  });
});
