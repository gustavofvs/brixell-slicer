import { describe, expect, it } from "vitest";
import { t } from "@/i18n";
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
      unpairedEdges: 0,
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

  it("says nothing about mesh details that print the same", () => {
    const harmless = makePart({
      id: 4,
      report: { ...makePart().report, nonManifoldEdges: 502, degenerateTriangles: 563, isInverted: true },
    });
    const diag = diagnosePlate(makeState([harmless]));
    expect(diag.tone).toBe("ok");
    expect(diag.openMeshIds).toEqual([]);
    expect(answerSlicerQuestion("verificar malha", makeState([harmless])).action?.id).not.toBe("repairOpenMeshes");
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
    expect(diagnosePlate(sliced).tone).toBe("ok");

    // Without supports, what starts in mid air falls: that comes before the time and the cost.
    if (sliced.slice.status !== "done") throw new Error("not sliced");
    const { result } = sliced.slice;
    const falls = { ...sliced, slice: { ...sliced.slice, result: { ...result, summary: { ...result.summary, floatingStarts: [7.2] } } } };
    expect(diagnosePlate(falls)).toMatchObject({ tone: "warn", headline: t.supportless.floating(1, "7,2") });
    const far = (waveReach: number) => ({ ...sliced, slice: { ...sliced.slice, result: { ...result, summary: { ...result.summary, waveReach } } } }) as SlicerState;
    expect(diagnosePlate(far(12)).tone).toBe("ok");
    expect(diagnosePlate(far(41))).toMatchObject({ tone: "warn", headline: t.supportless.farReach("41") });
  });

  it("inspects mesh overhangs and recommends optimizing orientation or enabling supports", () => {
    const makeBox = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number, vOff = 0) => ({
      verts: [
        minX, minY, minZ, maxX, minY, minZ, maxX, maxY, minZ, minX, maxY, minZ,
        minX, minY, maxZ, maxX, minY, maxZ, maxX, maxY, maxZ, minX, maxY, maxZ,
      ],
      tris: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7].map((i) => i + vOff),
    });

    // Wide cap floating on a tiny stem: rotating 180° eliminates all overhangs!
    const stem = makeBox(-5, 5, -5, 5, 0, 20, 0);
    const cap = makeBox(-25, 25, -25, 25, 20, 24, 8);
    const reducibleMesh = {
      positions: new Float32Array([...stem.verts, ...cap.verts]),
      indices: new Uint32Array([...stem.tris, ...cap.tris]),
    };

    const st = makeState([makePart({ id: 10 })]);
    const diag = diagnosePlate(st, (id) => (id === 10 ? reducibleMesh : undefined));
    expect(diag.needsSupportIds).toEqual([10]);
    // The engine looked at it and it holds itself: no warning, whatever the triangles say.
    expect(diagnosePlate(st, () => reducibleMesh, () => false).needsSupportIds).toEqual([]);
    expect(diag.reducibleSupportIds).toEqual([10]);
    // A calibration tower is that shape on purpose: no advice to turn it or hold it up.
    const tower = makeState([makePart({ id: 10, calibration: { bands: [] } as never })]);
    expect(diagnosePlate(tower, () => reducibleMesh)).toMatchObject({ needsSupportIds: [], reducibleSupportIds: [], lowAdhesionIds: [] });
    // Sliced with supports on: the time and the cost, not the same advice again.
    const settled: SlicerState = {
      ...st,
      overrides: { ...st.overrides, enable_support: true, brim_type: "auto_brim" },
      slice: {
        status: "done",
        stale: false,
        result: {
          engine: { id: "orca", name: "Orca", version: "2.3.0" },
          gcodePath: "/tmp/out.gcode",
          summary: { printSeconds: 3600, layerCount: 1, mmPerFilament: [1], gramsPerFilament: [1], filamentChanges: 0, maxZ: 30 },
          cost: { filament: 1, energy: 0, machineWear: 0, failures: 0, total: 1 },
        },
      },
    };
    expect(diagnosePlate(settled, () => reducibleMesh).badge).toBe(t.assistant.status.sliced);
    expect(answerSlicerQuestion("precisa de suporte?", st, (id) => (id === 10 ? reducibleMesh : undefined)).action?.id).toBe("orient");

    // Symmetric 3-axis jack (wide flat caps along ±X, ±Y and ±Z): every orientation leaves big overhangs -> enableSupports!
    const parts = [
      makeBox(-20, 20, -20, 20, 20, 24, 0),
      makeBox(-20, 20, -20, 20, -24, -20, 8),
      makeBox(20, 24, -20, 20, -20, 20, 16),
      makeBox(-24, -20, -20, 20, -20, 20, 24),
      makeBox(-20, 20, 20, 24, -20, 20, 32),
      makeBox(-20, 20, -24, -20, -20, 20, 40),
    ];
    const alwaysOverhang = {
      positions: new Float32Array(parts.flatMap((p) => p.verts)),
      indices: new Uint32Array(parts.flatMap((p) => p.tris)),
    };

    const st2 = makeState([makePart({ id: 11 })]);
    const diag2 = diagnosePlate(st2, (id) => (id === 11 ? alwaysOverhang : undefined));
    expect(diag2.needsSupportIds).toEqual([11]);
    expect(diag2.reducibleSupportIds).toEqual([]);
    expect(answerSlicerQuestion("precisa de suporte?", st2, (id) => (id === 11 ? alwaysOverhang : undefined)).action?.id).toBe("enableSupports");
  });
});
