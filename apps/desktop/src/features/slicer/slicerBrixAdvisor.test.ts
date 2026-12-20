import { describe, expect, it } from "vitest";
import { t } from "@/i18n/pt-BR";
import { answerSlicerQuestion, diagnosePlate } from "./slicerBrixAdvisor";
import { initialState, type PlateObject, type SlicerState } from "./state";
import type { PrinterSetup } from "./types";

const setup: PrinterSetup = {
  machine: {
    name: "Anycubic Kobra 4 0.4 nozzle",
    model: "Kobra 4",
    bedPolygon: [
      [0, 0],
      [250, 0],
      [250, 250],
      [0, 250],
    ],
    bedSize: [250, 250],
    maxHeight: 250,
    nozzleDiameter: 0.4,
    multiMaterial: true,
    user: false,
  },
  processes: [{ name: "0.20mm Standard", layerHeight: 0.2, values: { layer_height: 0.2 }, user: false }],
  defaultProcess: "0.20mm Standard",
  filaments: [{ name: "Anycubic PLA", material: "PLA", vendor: "Anycubic", density: 1.24, diameterMm: 1.75, costPerKg: 100, nozzleTemp: 210, bedTemp: 60, user: false }],
  defaultFilament: "Anycubic PLA",
  settings: [],
  strengths: [],
};

function makeState(objects: PlateObject[] = []): SlicerState {
  return {
    ...initialState({ pricePerKg: [100], printerWatts: 120, energyPriceKwh: 0.9, printerPrice: 2500, printerLifetimeHours: 2000, failureRate: 0.1 }),
    setup,
    process: "0.20mm Standard",
    objects,
    view: "prepare",
  };
}

function makePart(overrides: Partial<PlateObject> = {}): PlateObject {
  return {
    id: 1,
    name: "benchy.stl",
    source: "/tmp/benchy.stl",
    filament: 1,
    addedAt: 0,
    report: {
      triangleCount: 1000,
      vertexCount: 500,
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 30 } },
      volumeMm3: 10000,
      surfaceAreaMm2: 5000,
      openEdges: 0,
      nonManifoldEdges: 0,
      degenerateTriangles: 0,
      isWatertight: true,
      isInverted: false,
    },
    placement: { x: 125, y: 125, rotation: [0, 0, 0], scale: 1 },
    footprint: { minX: -20, maxX: 20, minY: -20, maxY: 20, lift: 0, height: 30 },
    ...overrides,
  };
}

describe("slicerBrixAdvisor", () => {
  it("diagnoses empty, ready, out-of-bounds, and open-mesh plates", () => {
    expect(diagnosePlate(makeState()).badge).toBe(t.assistant.status.empty);

    expect(diagnosePlate(makeState([makePart()])).tone).toBe("ok");

    const oob = makePart({ id: 2, placement: { x: 260, y: 125, rotation: [0, 0, 0], scale: 1 } });
    const oobDiag = diagnosePlate(makeState([oob]));
    expect(oobDiag.tone).toBe("warn");
    expect(oobDiag.outOfBoundsIds).toEqual([2]);

    const openMesh = makePart({
      id: 3,
      report: { ...makePart().report, openEdges: 6, isWatertight: false },
    });
    const meshDiag = diagnosePlate(makeState([openMesh]));
    expect(meshDiag.tone).toBe("warn");
    expect(meshDiag.openMeshIds).toEqual([3]);
  });

  it("answers plate checks, support advice, cost/time, and arrange requests with actions", () => {
    const oob = makePart({ id: 2, placement: { x: 260, y: 125, rotation: [0, 0, 0], scale: 1 } });
    expect(answerSlicerQuestion("verificar placa", makeState([oob])).action?.id).toBe("fitOutOfBounds");

    const ready = makeState([makePart()]);
    expect(answerSlicerQuestion("evitar suportes?", ready).action?.id).toBe("orient");
    expect(answerSlicerQuestion("organizar peças", ready).action?.id).toBe("arrange");

    const sliced: SlicerState = {
      ...ready,
      slice: {
        status: "done",
        stale: false,
        result: {
          engine: { id: "orca", name: "Orca", version: "2.3.0" },
          gcodePath: "/tmp/out.gcode",
          summary: {
            printSeconds: 3600,
            layerCount: 150,
            mmPerFilament: [5000],
            gramsPerFilament: [15.5],
            filamentChanges: 0,
            maxZ: 30,
          },
          cost: { filament: 1.55, energy: 0.11, machineWear: 2.0, failures: 0.37, total: 4.03 },
        },
      },
    };
    const costReply = answerSlicerQuestion("custo e tempo", sliced);
    expect(costReply.text).toContain("15,5 g");
    expect(costReply.action?.id).toBe("openPrinter");
  });
});
