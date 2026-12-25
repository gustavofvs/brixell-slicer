import { describe, expect, it } from "vitest";
import { t } from "@/i18n";
import type { CloudJob, PrinterDetail } from "../cloudApi";
import { answerUserQuestion, buildProactiveTips } from "./brixAdvisor";

const detail: PrinterDetail = {
  printer: { id: 1, name: "Kobra 4", model: "Anycubic Kobra 4", online: true, busy: false },
  ace: [
    {
      id: 0,
      name: "ACE Pro",
      temp: 30,
      humidity: 42,
      loadedSlot: 0,
      autoFeed: true,
      drying: { active: false, targetTemp: 0, durationMinutes: 0, remainingMinutes: 0 },
      slots: [
        { index: 0, material: "PLA", color: [255, 0, 0], loaded: true, rfid: true },
        { index: 1, material: "PETG", color: [0, 0, 255], loaded: true, rfid: false },
      ],
    },
  ],
  temperatures: { nozzle: 28, targetNozzle: 0, bed: 25, targetBed: 0, nozzleLimit: [0, 320], bedLimit: [0, 110] },
  device: {
    firmware: "1.0",
    latestFirmware: "1.0",
    firmwareUpdateAvailable: false,
    printCount: 5,
    totalPrintTime: "10h",
    materialUsed: "1kg",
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

const job: CloudJob = {
  projectId: 10,
  printerId: 1,
  name: "caixa",
  state: "printing",
  statusCode: 1,
  progress: 50,
  remainingMinutes: 30,
  elapsedMinutes: 30,
  currentLayer: 50,
  totalLayers: 100,
  layerHeight: 0.2,
  totalTime: "1h",
  filamentUsedMm: 5000,
  fanSpeed: 100,
  targetNozzleTemp: 210,
  targetBedTemp: 60,
  speedMode: 2,
  speedModes: [{ mode: 1, title: "Silencioso" }],
  reason: null,
  imageUrl: null,
};

describe("brixAdvisor", () => {
  it("builds proactive tips for empty bed and high humidity", () => {
    const tips = buildProactiveTips({ detail, job: null, bedCheck: null, lightOn: false });
    expect(tips.some((t) => t.actions?.some((a) => a.id === "checkBed"))).toBe(true);
    expect(tips.some((t) => t.text.includes("45°C"))).toBe(true);
  });

  it("answers drying questions with safe mixed-material cap and action", () => {
    const ans = answerUserQuestion("qual secagem voce recomenda?", { detail, job: null, bedCheck: null, lightOn: false });
    expect(ans.text).toContain("PLA");
    expect(ans.text).toContain("45°C");
    expect(ans.actions?.some((a) => a.id === "startRecommendedDry")).toBe(true);
  });

  it("answers bed check questions and offers camera verification", () => {
    const ans = answerUserQuestion("a mesa está livre?", { detail, job: null, bedCheck: null, lightOn: false });
    expect(ans.actions?.some((a) => a.id === "checkBed")).toBe(true);
  });

  it("reports active job progress and remaining time", () => {
    const ans = answerUserQuestion("como ta a impressao?", { detail, job, bedCheck: null, lightOn: true });
    expect(ans.text).toContain("50%");
    expect(ans.text).toContain("30 min");
  });

  it("alerts proactively on low tracked spools and answers remaining grams", () => {
    const spools = {
      "0": { capacityGrams: 1000, remainingGrams: 85, material: "PLA", colorHex: "#ff0000", lastJobId: null, lastJobMm: 0, updatedAt: 1 },
      "1": { capacityGrams: 1000, remainingGrams: 640, material: "PETG", colorHex: "#0000ff", lastJobId: null, lastJobMm: 0, updatedAt: 1 },
    };
    const tips = buildProactiveTips({ detail, job: null, bedCheck: null, lightOn: false, spools });
    expect(tips.some((tip) => tip.text.includes("85 g"))).toBe(true);

    const ans = answerUserQuestion("Quanto filamento resta?", { detail, job: null, bedCheck: null, lightOn: false, spools });
    expect(ans.text).toContain("85 g");
    expect(ans.text).toContain("640 g");
  });
});

describe("lubrication", () => {
  const due = { totalHours: 320, sinceHours: 320, remainingHours: 0, everyHours: 300, doneAt: null, due: "hours", notify: true } as const;

  it("gives the tip only while it is due, and answers when asked", () => {
    const ctx = { detail, job: null, bedCheck: null, lightOn: false };
    expect(buildProactiveTips({ ...ctx, lubrication: due }).map((tip) => tip.id)).toContain("tip-lubrication");
    expect(buildProactiveTips({ ...ctx, lubrication: { ...due, notify: false } }).map((tip) => tip.id)).not.toContain("tip-lubrication");
    expect(answerUserQuestion("precisa de graxa?", { ...ctx, lubrication: { ...due, due: null, remainingHours: 41.2 } }).text).toContain("42 h");
    expect(answerUserQuestion("devo lubrificar?", ctx).text).toContain("não informou");
  });
});

describe("a Bambu Lab in the local network", () => {
  const local = { control: "readOnly", problem: null, alerts: [], fans: { part: 0, aux: null, box: null }, lightOn: false, cameraOff: false, aiOn: null, dual: false } as const;
  const watched: PrinterDetail = { ...detail, ace: detail.ace.map((b) => ({ ...b, dryMax: null })), local: { ...local, alerts: [] } };
  const ctx = (d: PrinterDetail) => ({ detail: d, job: null, bedCheck: null, lightOn: false });

  it("offers no order the printer would refuse", () => {
    const orders = ["checkBed", "startRecommendedDry", "preheatPla", "preheatPetg", "coolDown", "silentMode", "homeAll"];
    const said = [...buildProactiveTips(ctx(watched)), ...["a mesa está livre?", "resfriar", "secar", "oi"].map((q) => answerUserQuestion(q, ctx(watched)))];
    expect(said.flatMap((m) => m.actions ?? []).filter((a) => orders.includes(a.id))).toEqual([]);
  });

  it("says that the camera does not check its plate and that the AMS does not dry", () => {
    const free = { ...watched, local: { ...watched.local!, control: "full" as const } };
    expect(answerUserQuestion("a mesa está livre?", ctx(free)).text).toBe(t.bambu.noBedCheck);
    expect(answerUserQuestion("qual secagem voce recomenda?", ctx(free)).text).toBe(t.bambu.noDryer);
  });
});
