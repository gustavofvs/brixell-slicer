import { describe, expect, it, vi } from "vitest";
import type { MoveAxis, MoveDirection } from "../cloudApi";
import {
  defaultBedCheckConfig,
  GRID_COLS,
  GRID_ROWS,
  SAMPLE_HEIGHT,
  SAMPLE_WIDTH,
  SIGNATURE_VERSION,
  type FramePixels,
} from "./bedCheck";
import {
  runSafeBedInspection,
  runSafeCleanCalibration,
  splitSafeSteps,
  type BedCheckStage,
  type SafePositionDeps,
} from "./bedPositioning";

function makeSolidFrame(rgb: [number, number, number]): FramePixels {
  const data = new Uint8ClampedArray(SAMPLE_WIDTH * SAMPLE_HEIGHT * 4);
  for (let i = 0; i < SAMPLE_WIDTH * SAMPLE_HEIGHT; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT, data };
}

function makeDeps(overrides: Partial<SafePositionDeps> = {}) {
  const moves: { axis: MoveAxis; direction: MoveDirection; distanceMm: number }[] = [];
  const stages: BedCheckStage[] = [];
  const controller = new AbortController();
  const brightFrame = makeSolidFrame([72, 74, 78]);

  const deps: SafePositionDeps = {
    online: true,
    busy: false,
    axisMoveSupported: true,
    lightSupported: true,
    lightOn: true,
    config: defaultBedCheckConfig(260),
    signal: controller.signal,
    onStage: (s) => stages.push(s),
    ensureCameraLive: vi.fn(async () => true),
    captureFrame: vi.fn(() => brightFrame),
    turnLightOn: vi.fn(async () => {}),
    moveAxis: vi.fn(async (axis, direction, distanceMm) => {
      moves.push({ axis, direction, distanceMm });
    }),
    sleep: async () => {},
    ...overrides,
  };

  return { deps, moves, stages, controller };
}

describe("splitSafeSteps", () => {
  it("splits travel distances into chunks <= 50 mm", () => {
    expect(splitSafeSteps(130, 50)).toEqual([50, 50, 30]);
    expect(splitSafeSteps(100, 50)).toEqual([50, 50]);
    expect(splitSafeSteps(45, 50)).toEqual([45]);
    expect(splitSafeSteps(0, 50)).toEqual([]);
  });
});

describe("bedPositioning safety contract", () => {
  it("raises Z in safe steps BEFORE homing XY and centering Y, and NEVER sends Z home", async () => {
    const { deps, moves, stages } = makeDeps();
    const outcome = await runSafeBedInspection(deps, null);

    expect(outcome.kind).toBe("done");
    if (outcome.kind === "done") {
      expect(outcome.result.positioned).toBe(true);
      expect(outcome.result.framesUsed).toBe(3);
    }

    expect(moves).toEqual([
      { axis: "z", direction: "positive", distanceMm: 50 },
      { axis: "z", direction: "positive", distanceMm: 50 },
      { axis: "xy", direction: "home", distanceMm: 0 },
      { axis: "y", direction: "positive", distanceMm: 50 },
      { axis: "y", direction: "positive", distanceMm: 50 },
      { axis: "y", direction: "positive", distanceMm: 30 },
    ]);
    expect(moves.some((m) => m.axis === "z" && m.direction === "home")).toBe(false);
    expect(stages).toContain("liftingZ");
    expect(stages).toContain("homingXY");
    expect(stages).toContain("centeringBed");
    expect(stages).toContain("settling");
  });

  it("sends ZERO move commands when printer is busy, offline, or axis move is unsupported", async () => {
    for (const patch of [
      { busy: true },
      { online: false },
      { axisMoveSupported: false },
      { config: { ...defaultBedCheckConfig(260), autoPosition: false } },
    ] satisfies Partial<SafePositionDeps>[]) {
      const { deps, moves } = makeDeps(patch);
      const outcome = await runSafeBedInspection(deps, null);
      expect(outcome.kind).toBe("done");
      expect(moves).toHaveLength(0);
      if (outcome.kind === "done") {
        expect(outcome.result.positioned).toBe(false);
      }
    }
  });

  it("aborts cleanly when AbortSignal fires mid-sequence", async () => {
    const controller = new AbortController();
    const { deps, moves } = makeDeps({
      signal: controller.signal,
      moveAxis: vi.fn(async (axis, direction, distanceMm) => {
        moves.push({ axis, direction, distanceMm });
        if (axis === "xy") controller.abort();
      }),
    });

    const outcome = await runSafeBedInspection(deps, null);
    expect(outcome.kind).toBe("cancelled");
    expect(moves.some((m) => m.axis === "y")).toBe(false);
  });

  it("automatically turns on the light when the initial frame is dark", async () => {
    let lit = false;
    const dark = makeSolidFrame([8, 8, 10]);
    const bright = makeSolidFrame([80, 82, 85]);
    const turnLightOn = vi.fn(async () => {
      lit = true;
    });

    const { deps, stages } = makeDeps({
      lightOn: false,
      turnLightOn,
      captureFrame: vi.fn(() => (lit ? bright : dark)),
    });

    const outcome = await runSafeBedInspection(deps, null);
    expect(turnLightOn).toHaveBeenCalledTimes(1);
    expect(stages).toContain("lighting");
    expect(outcome.kind).toBe("done");
    if (outcome.kind === "done") {
      expect(outcome.result.status).toBe("clear");
    }
  });

  it("tolerates soft max_z limit error on second +Z chunk after initial +50 mm clearance succeeded", async () => {
    let zCalls = 0;
    const { deps, moves } = makeDeps({
      moveAxis: vi.fn(async (axis, direction, distanceMm) => {
        moves.push({ axis, direction, distanceMm });
        if (axis === "z") {
          zCalls++;
          if (zCalls === 2) throw new Error("soft endstop Z");
        }
      }),
    });

    const outcome = await runSafeBedInspection(deps, null);
    expect(outcome.kind).toBe("done");
    expect(moves.some((m) => m.axis === "xy" && m.direction === "home")).toBe(true);
    expect(moves.some((m) => m.axis === "y" && m.direction === "positive")).toBe(true);
  });

  it("aborts motion safely and NEVER homes XY if the first +Z lift fails", async () => {
    const { deps, moves } = makeDeps({
      moveAxis: vi.fn(async (axis, direction, distanceMm) => {
        moves.push({ axis, direction, distanceMm });
        if (axis === "z") throw new Error("axis fault");
      }),
    });

    const outcome = await runSafeBedInspection(deps, null);
    expect(outcome.kind).toBe("motionError");
    expect(moves).toEqual([{ axis: "z", direction: "positive", distanceMm: 50 }]);
  });

  it("calibrates a v2 12x8 clean-bed signature at the exact same centered Y pose", async () => {
    const { deps, moves } = makeDeps();
    const outcome = await runSafeCleanCalibration(deps);

    expect(outcome.kind).toBe("done");
    expect(moves[0]).toEqual({ axis: "z", direction: "positive", distanceMm: 50 });
    expect(moves.some((m) => m.axis === "xy" && m.direction === "home")).toBe(true);
    if (outcome.kind === "done") {
      expect(outcome.positioned).toBe(true);
      expect(outcome.framesUsed).toBe(3);
      expect(outcome.signature.version).toBe(SIGNATURE_VERSION);
      expect(outcome.signature.cols).toBe(GRID_COLS);
      expect(outcome.signature.rows).toBe(GRID_ROWS);
      expect(outcome.signature.centerYMm).toBe(130);
      expect(outcome.signature.cells).toHaveLength(GRID_COLS * GRID_ROWS);
    }
  });
});
